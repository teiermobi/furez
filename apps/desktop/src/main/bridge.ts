import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { err, ok, type Result, type SlotWrite } from '@frs/domain';
import {
  cameraError,
  isCameraErrorKind,
  type BluetoothBackup,
  type BluetoothFinding,
  type BluetoothPort,
  type BluetoothState,
  type CameraError,
  type CameraFile,
  type CameraPort,
  type MediaPort,
  type CameraStatus,
  type RestoreReport,
  type SlotSnapshot,
  type SlotWriteReport,
  type WirelessPort,
  type WirelessStage,
} from '@frs/application';
import { messages } from '../shared/i18n';

/**
 * fuji-bridge as a child process: newline-delimited JSON-RPC 2.0 over stdin/stdout (ADR 0001). The bridge owns the
 * USB connection; this client restarts it after a crash with growing pauses and fails calls in flight instead of
 * leaving them hanging, so the window never waits forever.
 */

const TIMEOUT = {
  status: 10_000,
  slots: 30_000,
  write: 60_000,
  file: 180_000,
  /** Listing a full card waits for ImageCaptureCore's catalog. */
  list: 60_000,
  media: 60_000,
  /** The connection to the camera may have to come back first. */
  photos: 240_000,
  /** A RAW file can be 60 MB; the bridge times out per MB itself, this is only the outer bound. */
  download: 600_000,
  /** Over Wi-Fi a film of several GB takes its time. */
  film: 3_600_000,
  bluetooth: 10_000,
  scan: 45_000,
  /** Pairing waits for a person to compare six digits, and connects again after it. */
  pair: 240_000,
  transfer: 180_000,
  /** A part of an update: some two hundred pieces, one at a time. */
  offer: 300_000,
  /** Someone may have to press OK on the camera in between. */
  open: 240_000,
  close: 30_000,
} as const;
const RESTART_DELAYS = [500, 1_000, 2_000, 5_000, 10_000, 30_000] as const;
const STABLE_AFTER = 30_000;

interface RpcSuccess {
  id: number;
  result: unknown;
}
interface RpcFailure {
  id: number | null;
  error: { code: number; message: string; data?: { kind?: string } };
}
interface RpcNotification {
  method: string;
  params?: {
    name?: string;
    stage?: WirelessStage;
    handle?: number;
    received?: number;
    size?: number;
    sent?: number;
    total?: number;
  };
}

interface Pending {
  resolve: (reply: Result<unknown, CameraError>) => void;
  timer: NodeJS.Timeout;
}

export type BridgeState = 'starting' | 'running' | 'missing';

export interface BridgeEvents {
  attached: [name: string | undefined];
  detached: [name: string | undefined];
  state: [state: BridgeState];
  photosStage: [stage: WirelessStage];
  photosProgress: [handle: number, received: number, size: number];
  bluetoothProgress: [sent: number, total: number];
}

export class BridgeClient extends EventEmitter<BridgeEvents> {
  private process: ChildProcessWithoutNullStreams | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private restarts = 0;
  private startedAt = 0;
  private stopping = false;
  state: BridgeState = 'starting';

  constructor(
    private readonly binary: string,
    private readonly log: (message: string) => void,
  ) {
    super();
  }

  start(): void {
    this.stopping = false;
    this.setState('starting');
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(this.binary, ['serve'], { stdio: 'pipe' });
    } catch (error) {
      this.log(`fuji-bridge does not start: ${String(error)}`);
      this.setState('missing');
      return;
    }
    this.process = child;
    this.startedAt = Date.now();
    child.on('spawn', () => {
      this.setState('running');
    });
    child.on('error', (error) => {
      this.log(`fuji-bridge: ${error.message}`);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') this.setState('missing');
    });
    child.on('exit', (code, signal) => {
      this.process = undefined;
      this.failAll(
        cameraError('BRIDGE_UNAVAILABLE', messages.app.restarted, `exit ${code ?? signal ?? '?'}`),
      );
      if (this.stopping || this.state === 'missing') return;
      if (Date.now() - this.startedAt > STABLE_AFTER) this.restarts = 0;
      const delay = RESTART_DELAYS[Math.min(this.restarts++, RESTART_DELAYS.length - 1)];
      this.setState('starting');
      setTimeout(() => {
        if (!this.stopping) this.start();
      }, delay);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      this.log(`fuji-bridge: ${chunk.toString('utf8').trim()}`);
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      this.receive(line);
    });
  }

  stop(): void {
    this.stopping = true;
    // Closing stdin ends the serve loop cleanly (the bridge exits on EOF).
    this.process?.stdin.end();
    this.failAll(cameraError('BRIDGE_UNAVAILABLE', messages.app.quitting));
  }

  request<T>(method: string, params: unknown, timeout: number): Promise<Result<T, CameraError>> {
    const child = this.process;
    if (!child || this.state !== 'running') {
      const message = this.state === 'missing' ? messages.app.noModule : messages.app.starting;
      return Promise.resolve(err(cameraError('BRIDGE_UNAVAILABLE', message)));
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(err(cameraError('TIMEOUT', messages.app.noAnswer, `${method} after ${timeout} ms`)));
      }, timeout);
      this.pending.set(id, { resolve: resolve as Pending['resolve'], timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  private receive(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.log(`fuji-bridge: unreadable line (${line.length} characters)`);
      return;
    }
    if (!message || typeof message !== 'object') return;
    if ('method' in message) {
      const note = message as RpcNotification;
      if (note.method === 'camera.attached') this.emit('attached', note.params?.name);
      if (note.method === 'camera.detached') this.emit('detached', note.params?.name);
      if (note.method === 'photos.stage' && note.params?.stage) this.emit('photosStage', note.params.stage);
      if (note.method === 'photos.progress' && note.params) {
        const { handle, received, size } = note.params;
        if (handle !== undefined && received !== undefined && size !== undefined)
          this.emit('photosProgress', handle, received, size);
      }
      if (note.method === 'bluetooth.progress' && note.params) {
        const { sent, total } = note.params;
        if (sent !== undefined && total !== undefined) this.emit('bluetoothProgress', sent, total);
      }
      return;
    }
    const id = (message as { id?: unknown }).id;
    if (typeof id !== 'number') return;
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if ('error' in message) {
      const failure = (message as RpcFailure).error;
      const kind = failure.data?.kind ?? 'INTERNAL';
      entry.resolve(err(cameraError(isCameraErrorKind(kind) ? kind : 'INTERNAL', failure.message)));
    } else {
      entry.resolve(ok((message as RpcSuccess).result));
    }
  }

  private failAll(error: CameraError): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve(err(error));
      this.pending.delete(id);
    }
  }

  private setState(state: BridgeState): void {
    if (this.state === state) return;
    this.state = state;
    this.emit('state', state);
  }
}

interface SettingsFilePayload {
  size: number;
  sha256: string;
  model: string;
  base64: string;
}

const bytes = (payload: SettingsFilePayload): Uint8Array =>
  new Uint8Array(Buffer.from(payload.base64, 'base64'));
const base64 = (file: Uint8Array): string => Buffer.from(file).toString('base64');

/** CameraPort over the bridge: the method names and parameters of BridgeService.swift. */
export class BridgeCamera implements CameraPort {
  constructor(private readonly bridge: BridgeClient) {}

  async status(): Promise<Result<CameraStatus | undefined, CameraError>> {
    const reply = await this.bridge.request<{ connected: boolean; camera?: CameraStatus }>(
      'camera.status',
      {},
      TIMEOUT.status,
    );
    return reply.ok ? ok(reply.value.connected ? reply.value.camera : undefined) : reply;
  }

  async readSlots(): Promise<Result<SlotSnapshot[], CameraError>> {
    const reply = await this.bridge.request<{ slots: SlotSnapshot[] }>('camera.readSlots', {}, TIMEOUT.slots);
    return reply.ok ? ok(reply.value.slots) : reply;
  }

  writeSlot(
    index: number,
    writes: readonly SlotWrite[],
    name?: string,
  ): Promise<Result<SlotWriteReport, CameraError>> {
    const params =
      name === undefined ? { index, writes, confirm: true } : { index, writes, name, confirm: true };
    return this.bridge.request<SlotWriteReport>('camera.writeSlot', params, TIMEOUT.write);
  }

  async readSettingsFile(): Promise<Result<Uint8Array, CameraError>> {
    const reply = await this.bridge.request<SettingsFilePayload>('camera.readSettingsFile', {}, TIMEOUT.file);
    return reply.ok ? ok(bytes(reply.value)) : reply;
  }

  async restoreSettingsFile(file: Uint8Array): Promise<Result<RestoreReport, CameraError>> {
    const reply = await this.bridge.request<{ before: SettingsFilePayload; after: SettingsFilePayload }>(
      'camera.restoreSettingsFile',
      { base64: base64(file), confirm: true },
      TIMEOUT.file,
    );
    return reply.ok ? ok({ before: bytes(reply.value.before), after: bytes(reply.value.after) }) : reply;
  }

  async offerSettingsFile(file: Uint8Array): Promise<Result<true, CameraError>> {
    const reply = await this.bridge.request(
      'camera.offerSettingsFile',
      { base64: base64(file), confirm: true },
      TIMEOUT.write,
    );
    return reply.ok ? ok(true) : reply;
  }
}

interface MediaBytes {
  length: number;
  base64: string;
}

const fromBase64 = (payload: MediaBytes): Uint8Array => new Uint8Array(Buffer.from(payload.base64, 'base64'));

/** MediaPort over the bridge: the media.* methods of BridgeService.swift. Read-only on the card. */
export class BridgeMedia implements MediaPort {
  constructor(private readonly bridge: BridgeClient) {}

  async list(): Promise<Result<CameraFile[], CameraError>> {
    const reply = await this.bridge.request<{ files: CameraFile[] }>('media.list', {}, TIMEOUT.list);
    return reply.ok ? ok(reply.value.files) : reply;
  }

  async thumbnail(handle: number, maxPixels?: number): Promise<Result<Uint8Array, CameraError>> {
    const params = maxPixels === undefined ? { handle } : { handle, maxPixels };
    const reply = await this.bridge.request<MediaBytes>('media.thumbnail', params, TIMEOUT.media);
    return reply.ok ? ok(fromBase64(reply.value)) : reply;
  }

  async read(handle: number, offset: number, length: number): Promise<Result<Uint8Array, CameraError>> {
    const reply = await this.bridge.request<MediaBytes>(
      'media.read',
      { handle, offset, length },
      TIMEOUT.media,
    );
    return reply.ok ? ok(fromBase64(reply.value)) : reply;
  }

  async download(handle: number, folder: string, name: string): Promise<Result<string, CameraError>> {
    const reply = await this.bridge.request<{ name: string }>(
      'media.download',
      { handle, directory: folder, name },
      TIMEOUT.download,
    );
    return reply.ok ? ok(reply.value.name) : reply;
  }
}

/** WirelessPort over the bridge: the photos.* methods of BridgeService.swift. Read-only on the card. */
export class BridgeWireless implements WirelessPort {
  constructor(private readonly bridge: BridgeClient) {}

  async open(): Promise<Result<number, CameraError>> {
    const reply = await this.bridge.request<{ total: number }>('photos.open', {}, TIMEOUT.open);
    return reply.ok ? ok(reply.value.total) : reply;
  }

  async close(): Promise<void> {
    await this.bridge.request('photos.close', {}, TIMEOUT.close);
  }

  async page(start: number, count: number): Promise<Result<CameraFile[], CameraError>> {
    const reply = await this.bridge.request<{ files: CameraFile[] }>(
      'photos.list',
      { start, count },
      TIMEOUT.photos,
    );
    return reply.ok ? ok(reply.value.files) : reply;
  }

  thumbnail(handle: number): Promise<Result<Uint8Array, CameraError>> {
    return this.bytes('photos.thumbnail', { handle });
  }

  preview(handle: number): Promise<Result<Uint8Array, CameraError>> {
    return this.bytes('photos.preview', { handle });
  }

  read(handle: number, offset: number, length: number): Promise<Result<Uint8Array, CameraError>> {
    return this.bytes('photos.read', { handle, offset, length });
  }

  async download(handle: number, folder: string, name: string): Promise<Result<string, CameraError>> {
    const reply = await this.bridge.request<{ name: string }>(
      'photos.download',
      { handle, directory: folder, name },
      TIMEOUT.film,
    );
    return reply.ok ? ok(reply.value.name) : reply;
  }

  private async bytes(method: string, params: object): Promise<Result<Uint8Array, CameraError>> {
    const reply = await this.bridge.request<MediaBytes>(method, params, TIMEOUT.photos);
    return reply.ok ? ok(fromBase64(reply.value)) : reply;
  }
}

/** BluetoothPort over the bridge: the bluetooth.* methods of BridgeService.swift. */
export class BridgeBluetooth implements BluetoothPort {
  constructor(private readonly bridge: BridgeClient) {}

  async state(): Promise<Result<BluetoothState, CameraError>> {
    const reply = await this.bridge.request<{
      power: BluetoothState['power'];
      camera?: NonNullable<BluetoothState['camera']>;
      known?: string;
    }>('bluetooth.state', {}, TIMEOUT.bluetooth);
    if (!reply.ok) return reply;
    const { power, camera, known } = reply.value;
    return ok({ power, camera: camera ?? null, ...(known ? { known } : {}) });
  }

  async scan(): Promise<Result<BluetoothFinding[], CameraError>> {
    const reply = await this.bridge.request<{ cameras: BluetoothFinding[] }>(
      'bluetooth.scan',
      {},
      TIMEOUT.scan,
    );
    return reply.ok ? ok(reply.value.cameras) : reply;
  }

  connect(id: string): Promise<Result<NonNullable<BluetoothState['camera']>, CameraError>> {
    return this.bridge.request('bluetooth.connect', { id }, TIMEOUT.pair);
  }

  async disconnect(): Promise<void> {
    await this.bridge.request('bluetooth.disconnect', {}, TIMEOUT.bluetooth);
  }

  async backup(): Promise<Result<BluetoothBackup, CameraError>> {
    const reply = await this.bridge.request<{ size: number; base64: string }>(
      'bluetooth.backup',
      {},
      TIMEOUT.transfer,
    );
    return reply.ok
      ? ok({ size: reply.value.size, wire: new Uint8Array(Buffer.from(reply.value.base64, 'base64')) })
      : reply;
  }

  async restore(wire: Uint8Array): Promise<Result<true, CameraError>> {
    const reply = await this.bridge.request(
      'bluetooth.restore',
      { base64: base64(wire), confirm: true },
      TIMEOUT.transfer,
    );
    return reply.ok ? ok(true) : reply;
  }

  async offer(
    wire: Uint8Array,
    progress?: (share: number) => void,
    fast = false,
  ): Promise<Result<true, CameraError>> {
    const report = (sent: number, total: number): void => progress?.(sent / total);
    this.bridge.on('bluetoothProgress', report);
    try {
      const reply = await this.bridge.request(
        'bluetooth.offer',
        { base64: base64(wire), confirm: true, fast },
        TIMEOUT.offer,
      );
      return reply.ok ? ok(true) : reply;
    } finally {
      this.bridge.off('bluetoothProgress', report);
    }
  }
}
