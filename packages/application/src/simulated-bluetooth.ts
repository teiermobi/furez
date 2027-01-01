import { err, ok, type Result } from '@frs/domain';
import { cameraError, type CameraError } from './errors';
import type { BluetoothBackup, BluetoothFinding, BluetoothPort, BluetoothState, Compressor } from './ports';
import type { SimulatedCamera } from './simulator';

export interface BluetoothFaults {
  power?: 'off' | 'denied';
  /** The six digits are refused, once or so many times in a row. */
  refusePairing?: boolean | number;
  /** The next restore breaks off before the camera takes it. */
  cutRestore?: boolean;
  /** The link drops right after the next restore. */
  dropAfterRestore?: boolean;
  /** The camera is switched off right after the next restore; `powerCycle` switches it on again. */
  offAfterRestore?: boolean;
  /** This many restores arrive with one byte changed. */
  corruptRestores?: number;
  /** A menu is open for this many requests. */
  menuOpen?: number;
  /** The link drops during this many parts of an update. */
  cutOffers?: number;
  /** Wants no large pieces, */
  refusesFast?: boolean;
  /** or takes them and nothing arrives. */
  losesFast?: boolean;
  /** The next backup arrives damaged. */
  damageBackup?: boolean;
}

/** The body's number in the settings file. */
const NUMBER = { start: 0x34, end: 0x54 };
/** A byte the body changes by itself, as real ones do. */
const LIVE_OFFSET = 0x6e8;
const FINDING_ID = 'sim-0001';
/** So many steps a search takes, and a call until it is answered or taken for unanswered. */
const CALL_STEPS = 12;
/** In so many steps a part of an update travels. */
const OFFER_STEPS = 8;

/** The simulated camera over the air: the same settings as over the cable, and only while the cable is out. */
export class SimulatedBluetooth implements BluetoothPort {
  faults: BluetoothFaults = {};
  /** Backups and restores the app asked for, for tests. */
  readonly calls: string[] = [];
  private linked = false;
  private paired = false;
  private asleep = false;
  /** Counts how often a call was ended from this side. */
  private endings = 0;
  /** Whoever waits for the camera: it was switched on, or nobody wants it any more. */
  private readonly waiting = new Set<() => void>();

  constructor(
    private readonly camera: SimulatedCamera,
    private readonly compressor: Compressor,
    /** Milliseconds per step, so progress is visible in the app. */
    private readonly latency = 0,
  ) {}

  state(): Promise<Result<BluetoothState, CameraError>> {
    return Promise.resolve(
      ok({
        power: this.faults.power ?? 'on',
        camera: this.linked ? this.identity() : null,
        ...(this.paired ? { known: FINDING_ID } : {}),
      }),
    );
  }

  async scan(): Promise<Result<BluetoothFinding[], CameraError>> {
    await this.wait(CALL_STEPS);
    if (this.faults.power) return err(cameraError('BLUETOOTH_OFF', 'Bluetooth ist am Mac ausgeschaltet.'));
    if (this.asleep) return ok([]);
    return ok([{ id: FINDING_ID, model: this.camera.model, signal: -48 }]);
  }

  async connect(id: string): Promise<Result<NonNullable<BluetoothState['camera']>, CameraError>> {
    await this.wait(5);
    if (id !== FINDING_ID || this.asleep)
      return err(cameraError('NO_CAMERA', 'Diese Kamera ist nicht mehr zu sehen.'));
    if (this.faults.refusePairing) {
      const left = Number(this.faults.refusePairing) - 1;
      if (left > 0) this.faults.refusePairing = left;
      else delete this.faults.refusePairing;
      return err(cameraError('PAIRING_FAILED', 'Das Koppeln wurde abgelehnt.'));
    }
    this.linked = true;
    this.paired = true;
    return ok(this.identity());
  }

  async call(
    id: string,
    silence: (silent: boolean) => void,
  ): Promise<Result<NonNullable<BluetoothState['camera']>, CameraError>> {
    const began = this.endings;
    await this.wait(CALL_STEPS);
    if (this.faults.power) return err(cameraError('BLUETOOTH_OFF', 'Bluetooth ist am Mac ausgeschaltet.'));
    if (this.asleep && began === this.endings) {
      silence(true);
      await new Promise<void>((resolve) => this.waiting.add(resolve));
    }
    if (began !== this.endings) return err(cameraError('DISCONNECTED', 'Die Verbindung ist abgerissen.'));
    silence(false);
    return this.connect(id);
  }

  disconnect(): Promise<void> {
    this.linked = false;
    this.endings += 1;
    this.wakeWaiting();
    return Promise.resolve();
  }

  /** Switching the camera off and on: the link is gone, the settings stay. */
  powerCycle(): void {
    this.switchOff();
    this.switchOn();
  }

  switchOff(): void {
    this.linked = false;
    this.asleep = true;
  }

  switchOn(): void {
    if (this.asleep) this.camera.receiver?.restart();
    this.asleep = false;
    this.wakeWaiting();
  }

  /** As if it had been paired before the app was started. */
  know(): void {
    this.paired = true;
  }

  private wakeWaiting(): void {
    const waiting = [...this.waiting];
    this.waiting.clear();
    for (const wake of waiting) wake();
  }

  async backup(): Promise<Result<BluetoothBackup, CameraError>> {
    this.calls.push('backup');
    const closed = await this.closed();
    if (closed) return closed;
    this.camera.touchFile([
      { offset: LIVE_OFFSET, value: ((this.camera.peekFile()[LIVE_OFFSET] ?? 0) + 1) & 0xff },
    ]);
    // Real bodies leave out the last character of their number here.
    const file = this.camera.handedOut().slice();
    const end = file.subarray(NUMBER.start, NUMBER.end).indexOf(0);
    if (end > 0) file[NUMBER.start + end - 1] = 0;
    const wire = await this.compressor.deflate(file);
    if (this.faults.damageBackup) {
      delete this.faults.damageBackup;
      return ok({ wire: wire.slice(0, -40), size: file.length });
    }
    return ok({ wire, size: file.length });
  }

  async restore(wire: Uint8Array): Promise<Result<true, CameraError>> {
    this.calls.push('restore');
    const closed = await this.closed();
    if (closed) return closed;
    if (this.faults.cutRestore) {
      delete this.faults.cutRestore;
      this.linked = false;
      return err(cameraError('DISCONNECTED', 'Die Verbindung ist abgerissen.'));
    }
    const own = this.camera.peekFile().slice(NUMBER.start, NUMBER.end);
    const file = await this.compressor.inflate(wire, this.camera.peekFile().length);
    file.set(own, NUMBER.start);
    this.camera.replaceFile(file);
    if ((this.faults.corruptRestores ?? 0) > 0) {
      this.faults.corruptRestores = (this.faults.corruptRestores ?? 1) - 1;
      this.camera.touchFile([{ offset: 0x4000, value: ((this.camera.peekFile()[0x4000] ?? 0) + 1) & 0xff }]);
    }
    if (this.faults.dropAfterRestore) {
      delete this.faults.dropAfterRestore;
      this.linked = false;
    }
    if (this.faults.offAfterRestore) {
      delete this.faults.offAfterRestore;
      this.linked = false;
      this.asleep = true;
    }
    return ok(true);
  }

  async offer(
    wire: Uint8Array,
    progress?: (share: number) => void,
    fast = false,
  ): Promise<Result<true, CameraError>> {
    this.calls.push(fast ? 'offer fast' : 'offer');
    const closed = await this.closed();
    if (closed) return closed;
    for (let step = 1; step <= OFFER_STEPS; step++) {
      await this.wait(3);
      if ((this.faults.cutOffers ?? 0) > 0) {
        this.faults.cutOffers = (this.faults.cutOffers ?? 1) - 1;
        this.linked = false;
        return err(cameraError('DISCONNECTED', 'Die Verbindung ist abgerissen.'));
      }
      if (fast && this.faults.refusesFast)
        return err(cameraError('TRANSFER_FAILED', 'Die Verbindung ist abgerissen.'));
      progress?.(step / OFFER_STEPS);
    }
    if (fast && this.faults.losesFast) return ok(true);
    this.camera.receiver?.take(await this.compressor.inflate(wire, this.camera.peekFile().length));
    return ok(true);
  }

  /** Over Bluetooth the version has a leading zero: "01.12". */
  private identity(): NonNullable<BluetoothState['camera']> {
    return { model: this.camera.model, firmware: this.camera.firmware.padStart(5, '0') };
  }

  private async closed(): Promise<Result<never, CameraError> | undefined> {
    await this.wait(8);
    if (!this.linked) return err(cameraError('DISCONNECTED', 'Die Kamera ist nicht verbunden.'));
    if (this.camera.connected)
      return err(
        cameraError(
          'CAMERA_BUSY',
          'Solange das USB-Kabel steckt, gibt die Kamera über Bluetooth nichts heraus. Bitte abziehen.',
        ),
      );
    if ((this.faults.menuOpen ?? 0) > 0) {
      this.faults.menuOpen = (this.faults.menuOpen ?? 1) - 1;
      return err(
        cameraError(
          'CAMERA_BUSY',
          'Die Kamera gibt über Bluetooth gerade nichts heraus. Den Auslöser antippen, bis das Livebild zu sehen ist, und das USB-Kabel abziehen.',
        ),
      );
    }
    return undefined;
  }

  private async wait(steps: number): Promise<void> {
    if (this.latency <= 0) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, this.latency * steps);
    });
  }
}
