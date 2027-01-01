import {
  applyEdits,
  cameraSlotName,
  decodeSlot,
  DEFAULT_SETTINGS,
  encodeSlot,
  err,
  everyPlace,
  isFsNameOffset,
  normalizeSettings,
  ok,
  patchBankSlot,
  patchFsSlot,
  readBankSlots,
  SETTINGS_FILE,
  SLOT_PROPERTY,
  type BankMap,
  type ByteEdit,
  type FsMap,
  type NewRecipe,
  type Result,
  type SlotWrite,
} from '@frs/domain';
import { cameraError, type CameraError, type CameraErrorKind } from './errors';
import type { CameraPort, CameraStatus, RestoreReport, SlotSnapshot, SlotWriteReport } from './ports';
import { STARTER_RECIPES } from './seed';
import { SimulatedReceiver } from './simulated-receiver';

/**
 * A Fujifilm X-E5 in memory, for development without a body (`npm run start:sim`), the end-to-end tests and the
 * use-case tests. It answers like fuji-bridge, including the camera's refusals: DR and tones are locked while
 * D-Range Priority is on (PTP 0x201C), and the settings file comes back with fresh bookkeeping bytes.
 */
export interface SimulatorFaults {
  /** Every call fails with this error, as when the cable is out. */
  unplugged?: boolean;
  /** Refuse the next write of this property code (once). */
  refuseCode?: string;
  /** Lose the connection after this many value writes. */
  disconnectAfterWrites?: number;
  /** Change one more byte of the settings file on restore, outside the bookkeeping ranges. */
  corruptRestore?: boolean;
  /** Clear the recipe names of the FS slots on restore. */
  dropFsNames?: boolean;
  /** The cable is pulled while a part of an update is on its way (once). */
  disconnectOnOffer?: boolean;
  /** Fail the next settings-file download. */
  failDownload?: CameraErrorKind;
}

export interface SimulatorOptions {
  map: FsMap;
  /** Keeps C1–C7 in the settings file as well, as the body does; without it the file only holds FS1–FS3. */
  bankMap?: BankMap;
  firmware?: string;
  /** What is on the slots at the start. */
  starters?: readonly NewRecipe[];
  /** Milliseconds per PTP-like step, so progress is visible in the app. */
  latency?: number;
  serialNumber?: string;
  /** The FUREZ on it that takes updates; without it the camera takes none. */
  interfaceVersion?: string;
  /** Model name of the attached lens. Default null: a simulated body names no lens it does not have. */
  lens?: string | null;
}

const PTP_OK = '0x2001';
const PTP_ACCESS_DENIED = '0x201C';
const DR_PRIORITY_LOCKED = new Set<string>([
  SLOT_PROPERTY.dynamicRange,
  SLOT_PROPERTY.highlight,
  SLOT_PROPERTY.shadow,
]);
const CUSTOM_SLOTS = 7;
const BODY_START = 0x200;
const CHECKSUM_START = 0xa8;
const BOOKKEEPING_COUNTER = 5956;

export class SimulatedCamera implements CameraPort {
  faults: SimulatorFaults = {};
  connected = true;
  /** USB-KARTENLESER: like the X-E5, it then leaves the USB-mode property unanswered and keeps its settings. */
  cardReader = false;
  /** Calls the app made, for tests: "readSlots", "writeSlot C3", "restore". */
  readonly calls: string[] = [];
  readonly receiver: SimulatedReceiver | undefined;
  private slots: SlotSnapshot[];
  private file: Uint8Array;
  private readonly map: FsMap;
  private readonly bankMap: BankMap | undefined;
  private readonly starters: readonly NewRecipe[];
  readonly firmware: string;
  private readonly latency: number;
  private readonly serialNumber: string;
  private readonly lens: string | null;

  constructor(options: SimulatorOptions) {
    this.map = options.map;
    this.bankMap = options.bankMap;
    this.starters = options.starters ?? STARTER_RECIPES;
    this.firmware = options.firmware ?? options.map.firmware.verifiedBySource[0] ?? '1.00';
    this.latency = options.latency ?? 0;
    this.serialNumber = options.serialNumber ?? '5AB12345XE50';
    this.lens = options.lens ?? null;
    this.receiver =
      options.interfaceVersion === undefined ? undefined : new SimulatedReceiver(options.interfaceVersion);
    this.slots = Array.from({ length: CUSTOM_SLOTS }, (_, offset) => {
      const starter = this.starters[offset % this.starters.length];
      const settings = normalizeSettings(starter?.settings ?? DEFAULT_SETTINGS);
      return {
        index: offset + 1,
        name: cameraSlotName(starter?.name ?? ''),
        values: Object.fromEntries(encodeSlot(settings)),
        refused: {},
      };
    });
    this.file = this.syntheticFile();
  }

  async status(): Promise<Result<CameraStatus | undefined, CameraError>> {
    await this.wait();
    if (!this.connected || this.faults.unplugged) return ok(undefined);
    return ok({
      manufacturer: 'FUJIFILM',
      model: this.map.model,
      firmware: this.firmware,
      serialNumber: this.serialNumber,
      vendorExtension: 'fujifilm.co.jp: 1.0;',
      usbMode: this.cardReader
        ? { label: 'nicht USB RAW CONV./BACKUP RESTORE', allowsSettingsAccess: false }
        : { raw: 6, label: 'RAW CONV./BACKUP RESTORE', allowsSettingsAccess: true },
      advertisesSlotSelector: true,
      advertisesObjectTransfer: true,
      lens: this.lens,
      advertisedLensProperties: ['0xD36D'],
    });
  }

  async readSlots(): Promise<Result<SlotSnapshot[], CameraError>> {
    this.calls.push('readSlots');
    const gone = await this.check();
    if (gone) return gone;
    return ok(structuredClone(this.slots));
  }

  async writeSlot(
    index: number,
    writes: readonly SlotWrite[],
    name?: string,
  ): Promise<Result<SlotWriteReport, CameraError>> {
    this.calls.push(`writeSlot C${index}`);
    const gone = await this.check();
    if (gone) return gone;
    const slot = this.slots.find((entry) => entry.index === index);
    if (!slot) return err(cameraError('INVALID_PARAMS', `C${index} gibt es nicht.`));
    const results: SlotWriteReport['results'] = [];
    let completed = true;
    // As the bridge and the camera do it: an empty slot is taken into use with its name, with the settings of the moment.
    const isNamed = slot.name !== '';
    const rename = (text: string): void => {
      slot.name = text || slot.name;
      results.push({ code: '0xD18D', value: text.length, response: PTP_OK, accepted: true });
    };
    if (!isNamed && name) {
      slot.values = Object.fromEntries(encodeSlot(normalizeSettings(DEFAULT_SETTINGS)));
      rename(name);
    }
    for (const write of writes) {
      await this.wait();
      if (this.faults.disconnectAfterWrites !== undefined) {
        if (this.faults.disconnectAfterWrites <= 0) {
          this.connected = false;
          return err(cameraError('DISCONNECTED', 'Die Kamera wurde getrennt.'));
        }
        this.faults.disconnectAfterWrites -= 1;
      }
      const locked =
        DR_PRIORITY_LOCKED.has(write.code) && (slot.values[SLOT_PROPERTY.dynamicRangePriority] ?? 0) !== 0;
      const refusedOnce = write.code === this.faults.refuseCode;
      if (refusedOnce) delete this.faults.refuseCode;
      if (locked || refusedOnce) {
        results.push({ ...write, response: PTP_ACCESS_DENIED, accepted: false });
        completed = false;
        break;
      }
      slot.values[write.code] = write.value;
      results.push({ ...write, response: PTP_OK, accepted: true });
    }
    if (completed && isNamed && name !== undefined) rename(name);
    this.file = this.withBank(this.file, slot);
    return ok({ index, results, completed, after: structuredClone(slot) });
  }

  async readSettingsFile(): Promise<Result<Uint8Array, CameraError>> {
    this.calls.push('readSettingsFile');
    const gone = await this.check();
    if (gone) return gone;
    if (this.faults.failDownload) {
      const kind = this.faults.failDownload;
      delete this.faults.failDownload;
      return err(cameraError(kind, 'Die Einstellungsdatei konnte nicht gelesen werden.'));
    }
    return ok(this.handedOut());
  }

  async offerSettingsFile(file: Uint8Array): Promise<Result<true, CameraError>> {
    this.calls.push('offer');
    const gone = await this.check();
    if (gone) return gone;
    await this.wait(4);
    if (this.faults.disconnectOnOffer) {
      delete this.faults.disconnectOnOffer;
      this.connected = false;
      return err(cameraError('DISCONNECTED', 'Die Kamera wurde getrennt.'));
    }
    this.receiver?.take(file);
    return ok(true);
  }

  /** The settings file as an app gets it: with the answer to an app that has asked about an update. */
  handedOut(): Uint8Array {
    return this.receiver?.answerIn(this.file) ?? this.file.slice();
  }

  async restoreSettingsFile(file: Uint8Array): Promise<Result<RestoreReport, CameraError>> {
    this.calls.push('restore');
    const gone = await this.check();
    if (gone) return gone;
    if (file.length !== this.file.length)
      return err(cameraError('SIZE_MISMATCH', 'Die Datei hat die falsche Größe.'));
    const before = this.handedOut();
    const next = file.slice();
    // The body counts restores in its bookkeeping bytes and rewrites the checksum.
    next[BOOKKEEPING_COUNTER] = ((next[BOOKKEEPING_COUNTER] ?? 0) + 1) & 0xff;
    next[SETTINGS_FILE.checksumOffset] = ((next[SETTINGS_FILE.checksumOffset] ?? 0) + 1) & 0xff;
    if (this.faults.corruptRestore) next[BODY_START + 1] = ((next[BODY_START + 1] ?? 0) + 1) & 0xff;
    if (this.faults.dropFsNames)
      next.forEach((_, offset) => {
        if (isFsNameOffset(this.map, offset)) next[offset] = 0;
      });
    this.replaceFile(next);
    await this.wait(4);
    return ok({ before, after: this.handedOut() });
  }

  get model(): string {
    return this.map.model;
  }

  /** The settings file as it is in the body, for the simulated Bluetooth. */
  peekFile(): Uint8Array {
    return this.file.slice();
  }

  /** What the body does by itself: changes bytes and keeps its checksum right. */
  touchFile(edits: readonly ByteEdit[]): void {
    this.replaceFile(applyEdits(this.file, edits));
  }

  /** Takes a settings file as its own; C1–C7 follow it. */
  replaceFile(file: Uint8Array): void {
    this.file = file.slice();
    const { bankMap } = this;
    if (!bankMap) return;
    readBankSlots(bankMap, this.file, everyPlace(bankMap)).forEach((bank, index) => {
      const slot = this.slots[index];
      if (!slot) return;
      // Values no recipe has a word for stay as they are.
      const same = JSON.stringify(decodeSlot(slot.values).settings) === JSON.stringify(bank.settings);
      if (!same) slot.values = Object.fromEntries(encodeSlot(bank.settings));
      slot.name = bank.name;
    });
  }

  private withBank(file: Uint8Array, slot: SlotSnapshot): Uint8Array {
    if (!this.bankMap) return file;
    return patchBankSlot(this.bankMap, file, slot.index - 1, decodeSlot(slot.values).settings, {
      name: slot.name ?? '',
      proven: everyPlace(this.bankMap),
    }).file;
  }

  /** Simulates pulling (false) or plugging in (true) the cable. */
  plug(connected: boolean): void {
    this.connected = connected;
    if (connected) this.faults.unplugged = false;
  }

  private async check(): Promise<Result<never, CameraError> | undefined> {
    await this.wait();
    if (!this.connected || this.faults.unplugged)
      return err(cameraError('NO_CAMERA', 'Keine Kamera verbunden.'));
    return undefined;
  }

  private async wait(steps = 1): Promise<void> {
    if (this.latency <= 0) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, this.latency * steps);
    });
  }

  private syntheticFile(): Uint8Array {
    const encoder = new TextEncoder();
    let file: Uint8Array = new Uint8Array(this.map.fileSize);
    file.set(encoder.encode(SETTINGS_FILE.magic), 0);
    file.set(encoder.encode(this.map.model), SETTINGS_FILE.modelOffset);
    file.set(encoder.encode(this.serialNumber), SETTINGS_FILE.serialOffset);
    let sum = 0;
    for (let offset = CHECKSUM_START; offset < file.length; offset++) sum += file[offset] ?? 0;
    new DataView(file.buffer).setUint32(SETTINGS_FILE.checksumOffset, sum, true);
    this.map.slots.forEach((_, slotIndex) => {
      const starter = this.starters[(slotIndex + 1) % this.starters.length];
      if (starter?.settings)
        file = patchFsSlot(this.map, file, slotIndex, starter.settings, {
          includeUnverified: true,
          name: starter.name,
        }).file;
    });
    for (const slot of this.slots) file = this.withBank(file, slot);
    return file;
  }
}
