import {
  cameraSlotName,
  canNameFsSlots,
  canWriteFs,
  checkFsFile,
  checksumRest,
  decodeSlot,
  differingOffsets,
  diffSettings,
  err,
  isBankOffset,
  isFsNameOffset,
  isSameBody,
  normalizeSettings,
  ok,
  patchBankSlot,
  patchFsSlot,
  provenPlaces,
  readBankSlots,
  readFsSlots,
  readUpdateAnswer,
  sameUnproven,
  SETTING_NAMES,
  settingsFileSerial,
  withoutUpdateAnswer,
  type BankMap,
  type Clock,
  type FsMap,
  type FsSlot,
  type IdSource,
  type Issue,
  type ProvenPlaces,
  type Recipe,
  type RecipeSettings,
  type Result,
  type SettingChange,
  type SettingsPath,
  type UpdateAnswer,
} from '@frs/domain';
import { normalizeFirmware, type WriteOutcome } from './camera-service';
import { cameraError, type CameraError } from './errors';
import type { UpdateLink, UpdateReading } from './update-service';
import type {
  BackupStore,
  BluetoothFinding,
  BluetoothMemory,
  BluetoothPort,
  BluetoothState,
  BluetoothTrust,
  CameraBackup,
  CameraIdentity,
  Compressor,
  Hasher,
  Journal,
  PendingOperation,
} from './ports';

/** none: nothing written yet. returned and confirmed: see BluetoothTrust. */
export type BluetoothStage = 'none' | BluetoothTrust['stage'];

export interface BluetoothOverview {
  state: BluetoothState;
  /** Undefined until a camera is connected and known. */
  stage: BluetoothStage | undefined;
  /** The camera was connected again after the trial, so the last look can be taken. */
  reconnected: boolean;
  pending: PendingOperation | undefined;
  /** A trial, a recipe or a way back is under way; what is pending then is its own and not yet anyone's concern. */
  busy: boolean;
}

export interface BluetoothSlots {
  custom: BluetoothCustomSlot[];
  fs: FsSlot[];
}

export interface BluetoothCustomSlot {
  index: number;
  label: string;
  name: string;
  /** Never used so far. Writing puts it in use, with the camera's settings of that moment around the recipe. */
  empty: boolean;
  settings: RecipeSettings;
  /** Values this app is not sure of over Bluetooth. */
  uncertain: SettingsPath[];
  issues: Issue[];
}

export interface BluetoothPlan {
  id: string;
  /** "C3" or "FS1" */
  label: string;
  recipeName: string;
  cameraName: string;
  currentName?: string;
  nameChanges: boolean;
  turnsOn: boolean;
  /** A C slot never used so far: nothing in it counts, and the camera's settings of the moment go in with the recipe. */
  empty: boolean;
  currentSettings: RecipeSettings;
  target: RecipeSettings;
  changes: SettingChange[];
  kept: SettingsPath[];
  unsupported: SettingsPath[];
  /** The settings file the preview was made from. */
  base: Uint8Array;
}

/** waiting: the camera has a menu open, or the cable in, and is asked again until it answers. */
export type BluetoothStep = 'backup' | 'write' | 'verify' | 'waiting';

/** Why a backup was made, as it is stored with it. */
export interface BackupReasons {
  trial: string;
  manual: string;
  restore: string;
  update: string;
  write: (label: string) => string;
}

const GERMAN_REASONS: BackupReasons = {
  trial: 'Vor der Bluetooth-Probe',
  manual: 'Von Hand über Bluetooth',
  restore: 'Vor dem Zurückspielen über Bluetooth',
  update: 'Vor dem Aktualisieren von FUREZ über Bluetooth',
  write: (label) => `Vor dem Schreiben von ${label} über Bluetooth`,
};

export interface BluetoothServiceDeps {
  bluetooth: BluetoothPort;
  compressor: Compressor;
  backups: BackupStore;
  /** A journal of its own: an interrupted Bluetooth write is settled over Bluetooth. */
  journal: Journal;
  trust: BluetoothMemory;
  clock: Clock;
  ids: IdSource;
  fsMap: FsMap;
  bankMap: BankMap;
  step: (step: BluetoothStep) => void;
  /**
   * For a device the camera cannot be connected to by cable, such as a phone. A body then counts as known without a
   * USB backup: who it is comes from its own settings file, and the first backup over Bluetooth with the trial after it
   * (sent back unchanged, off and on, compared) stands in for the one over the cable.
   * C1–C7 stay closed, because only USB backups prove their places.
   */
  withoutUsb?: { hasher: Hasher };
  reasons?: BackupReasons;
  /** Milliseconds before a camera that was busy is asked again. */
  busyPause?: number;
  /** One line for the log: lengths and offsets, never a value. */
  note?: (line: string) => void;
}

/** A settings file that came over Bluetooth, with what is known about its camera. */
interface Reading {
  file: Uint8Array;
  wire: Uint8Array;
  identity: CameraIdentity;
  /** USB backups of the same body, newest first. */
  usb: CameraBackup[];
  /** What the camera said about an update. It lay in the file and is taken out of `file` and `wire`. */
  answer?: UpdateAnswer;
}

/** What a restore should leave in the camera, and the bytes that carry it. */
interface Delivery {
  label: string;
  file: Uint8Array;
  wire: Uint8Array;
}

/** More bytes than this changing by themselves is not a clock any more. */
const MAX_LIVE = 32;
/** Starting up and being used in between changes more: dates, counters, the last menu, the devices it knows. */
const MAX_AFTER_RESTART = 256;
/** No settings file unpacks to more than this. */
const LARGEST_FILE = 4 * 1024 * 1024;
/** Links drop after a restore; the camera is given this many chances to come back. */
const RECONNECTS = 3;
const SERIAL_VISIBLE_CHARACTERS = 4;
/** A camera that is busy is asked this often again: with the pauses of a transfer, two to three minutes. */
const BUSY_ASKS = 30;
const BUSY_PAUSE_MS = 1_000;
/** A part of an update takes about twenty seconds at most, so that little is lost when the link drops. */
const LARGEST_FAST_PART = 32 * 1024;
const LARGEST_PART = 16 * 1024;
const LEAST_PART = 4 * 1024;

/**
 * Recipes over Bluetooth. The camera only takes its whole settings file there, so the safety is stricter than over
 * USB: nothing is written before a backup over USB exists (see `withoutUsb` for the exception), an unchanged file has
 * gone there and back, and the camera has shown the same settings after being switched off and on. Every write makes a stored backup first, changes only
 * proven places, reads everything back, and puts the very bytes of the backup back when anything differs.
 */
export class BluetoothService {
  /** What macOS calls the connected camera, to find it again when the link drops. */
  private cameraId: string | undefined;
  private firmware: string | undefined;
  /** Counts connections after a link the camera ended, to tell one before the trial from one after. */
  private connections = 0;
  private triedAt: number | undefined;
  /** The last link was ended from here, not by the camera. */
  private closedHere = false;
  private stage: BluetoothStage | undefined;
  private busy = false;
  /** What `connect` has just read, for the first look at the places: every reading takes the camera some seconds. */
  private fresh: Reading | undefined;
  /** Bodies whose settings were stored before an update since the app was started. */
  private readonly secured = new Set<string>();
  private readonly reasons: BackupReasons;
  private step: BluetoothStep = 'backup';

  constructor(private readonly deps: BluetoothServiceDeps) {
    this.reasons = deps.reasons ?? GERMAN_REASONS;
  }

  async overview(): Promise<Result<BluetoothOverview, CameraError>> {
    const state = await this.deps.bluetooth.state();
    if (!state.ok) return state;
    const [pending] = await this.deps.journal.pending();
    return ok({
      state: state.value,
      stage: state.value.camera ? this.stage : undefined,
      reconnected: this.triedAt === undefined || this.connections > this.triedAt,
      pending: this.busy ? undefined : pending,
      busy: this.busy,
    });
  }

  scan(): Promise<Result<BluetoothFinding[], CameraError>> {
    return this.deps.bluetooth.scan();
  }

  async disconnect(): Promise<void> {
    this.stage = undefined;
    this.fresh = undefined;
    // A call that is given up, or a link the camera has ended before, was not closed here.
    if (await this.isLinked()) this.closedHere = true;
    await this.deps.bluetooth.disconnect();
  }

  /**
   * Only the link, with nothing read: for an app that wants the camera to be there before anybody asks for something. It
   * waits for a camera that is off until `disconnect`. `connect` goes on from there.
   */
  async call(id: string, silence: (silent: boolean) => void): Promise<Result<true, CameraError>> {
    const { bluetooth } = this.deps;
    return this.link(id, () => (bluetooth.call ? bluetooth.call(id, silence) : bluetooth.connect(id)));
  }

  private async isLinked(): Promise<boolean> {
    const state = await this.deps.bluetooth.state();
    return state.ok && state.value.camera !== null;
  }

  private async link(
    id: string,
    reach: () => ReturnType<BluetoothPort['connect']>,
  ): Promise<Result<true, CameraError>> {
    // Connecting over a link that is still up proves nothing about switching the camera off.
    const wasOpen = await this.isLinked();
    const connected = await reach();
    if (!connected.ok) return connected;
    const { model, firmware } = connected.value;
    // What was found out about a body holds for it until the app is closed.
    if (id !== this.cameraId || normalizeFirmware(firmware) !== this.firmware) this.stage = undefined;
    this.cameraId = id;
    this.firmware = normalizeFirmware(firmware);
    // Nor does a link this app closed itself.
    if (!wasOpen && !this.closedHere) this.connections += 1;
    this.closedHere = false;
    if (model !== this.deps.bankMap.model || !canWriteFs(this.deps.fsMap, this.firmware)) {
      await this.disconnect();
      return err(
        cameraError(
          'UNSUPPORTED_CAMERA',
          `Bluetooth geht nur mit der ${this.deps.bankMap.model} und Firmware ${this.deps.fsMap.firmware.verifiedBySource.join(' oder ')}. Diese Kamera ist eine ${model} mit Firmware ${this.firmware}.`,
        ),
      );
    }
    return ok(true);
  }

  /** Connects, checks model and firmware, reads the settings once and finds out how far this body has come. */
  async connect(id: string): Promise<Result<BluetoothStage, CameraError>> {
    const called = this.cameraId === id && (await this.isLinked());
    const linked = called ? ok(true) : await this.link(id, () => this.deps.bluetooth.connect(id));
    if (!linked.ok) return linked;
    const reading = await this.read();
    if (!reading.ok) {
      await this.disconnect();
      return reading;
    }
    this.stage = (await this.trustOf(reading.value))?.stage ?? 'none';
    // The trial is from an earlier start of the app: what the camera did since then, nobody saw.
    if (this.stage === 'returned') this.triedAt ??= this.connections;
    this.fresh = reading.value;
    return ok(this.stage);
  }

  /**
   * The first thing ever written to a body over Bluetooth: its own settings, unchanged, in the very bytes it sent.
   * Two backups before it show what the camera changes by itself.
   */
  tryOut(): Promise<Result<BluetoothStage, CameraError>> {
    return this.alone(() => this.runTrial());
  }

  private async runTrial(): Promise<Result<BluetoothStage, CameraError>> {
    const open = await this.noPending();
    if (!open.ok) return open;
    this.go('backup');
    const watched = await this.watch();
    if (!watched.ok) return watched;
    const { reading, live } = watched.value;
    const backup = await this.store(reading, this.reasons.trial);
    if (!backup.ok) return backup;
    const operation = this.operation('Bluetooth-Probe', backup.value);
    await this.deps.journal.begin(operation);
    this.go('write');
    const sent = await this.patiently(() => this.deps.bluetooth.restore(reading.wire));
    this.go('verify');
    const after = await this.readAgain();
    if (!after.ok) return err(unverified('die Probe', after.error));
    const differences = this.unexpected(reading.file, after.value.file, live);
    if (differences.length > 0)
      return err(
        cameraError(
          'ROLLBACK_FAILED',
          'Nach der Probe stehen andere Werte in der Kamera. Bitte das Backup über Bluetooth noch einmal zurückspielen oder das letzte Backup über das Kabel.',
          offsetText(differences),
        ),
      );
    await this.deps.journal.finish(operation.id);
    // The settings are whole, but the way there was not: nothing learnt, nothing broken.
    if (!sent.ok) return sent;
    await this.remember(reading, { stage: 'returned', backupId: backup.value.id, live });
    this.triedAt = this.connections;
    this.stage = 'returned';
    return ok(this.stage);
  }

  /** After switching the camera off and on: are its settings still the ones from the trial? */
  confirmTrial(): Promise<Result<BluetoothStage, CameraError>> {
    return this.alone(() => this.compareAfterRestart());
  }

  private async compareAfterRestart(): Promise<Result<BluetoothStage, CameraError>> {
    const reading = await this.read();
    if (!reading.ok) return reading;
    const trust = await this.trustOf(reading.value);
    if (!trust) return err(notTriedYet());
    if (this.triedAt !== undefined && this.connections <= this.triedAt)
      return err(cameraError('NOT_TRIED_YET', 'Bitte die Kamera zuerst aus- und wieder einschalten.'));
    const backup = await this.deps.backups.load(trust.backupId);
    if (!backup) return err(cameraError('BACKUP_NOT_FOUND', 'Das Backup der Probe fehlt.'));
    const differences = this.unexpected(backup.settingsFile, reading.value.file, trust.live);
    const recipes = differences.filter((offset) => this.isRecipeOffset(offset));
    if (recipes.length > 0 || differences.length > MAX_AFTER_RESTART)
      return err(
        cameraError(
          'TRANSFER_FAILED',
          'Nach dem Einschalten stehen andere Werte in der Kamera als bei der Probe. Bluetooth bleibt darum gesperrt. Hast du inzwischen etwas an der Kamera verstellt, mach die Probe noch einmal.',
          offsetText(differences),
        ),
      );
    await this.remember(reading.value, { ...trust, stage: 'confirmed' });
    this.stage = 'confirmed';
    return ok(this.stage);
  }

  async readSlots(): Promise<Result<BluetoothSlots, CameraError>> {
    const reading = this.fresh ? ok(this.fresh) : await this.read();
    this.fresh = undefined;
    if (!reading.ok) return reading;
    const { file } = reading.value;
    const proven = this.proven(reading.value);
    const custom = readBankSlots(this.deps.bankMap, file, proven).map((slot, index): BluetoothCustomSlot => {
      const known = this.knownSettings(reading.value, index, proven);
      return {
        index: index + 1,
        label: slot.slot,
        name: slot.name,
        empty: slot.empty,
        settings: known ? this.withProven(known, slot.settings, slot.uncertain) : slot.settings,
        uncertain: known ? [] : slot.uncertain,
        issues: slot.issues,
      };
    });
    return ok({ custom, fs: readFsSlots(this.deps.fsMap, file) });
  }

  /** What a recipe would change in "C3" or "FS1". Writes nothing. */
  async prepare(label: string, recipe: Recipe): Promise<Result<BluetoothPlan, CameraError>> {
    const ready = await this.readyToWrite();
    if (!ready.ok) return ready;
    const reading = await this.read();
    if (!reading.ok) return reading;
    return this.plan(reading.value, label, recipe.name, normalizeSettings(recipe.settings));
  }

  execute(plan: BluetoothPlan): Promise<Result<WriteOutcome, CameraError>> {
    return this.alone(() => this.write(plan));
  }

  private async write(plan: BluetoothPlan): Promise<Result<WriteOutcome, CameraError>> {
    const ready = await this.readyToWrite();
    if (!ready.ok) return ready;
    this.go('backup');
    const reading = await this.read();
    if (!reading.ok) return reading;
    const trust = await this.trustOf(reading.value);
    if (trust?.stage !== 'confirmed') return err(notTriedYet());
    const backup = await this.store(reading.value, this.reasons.write(plan.label));
    if (!backup.ok) return backup;
    const moved = differingOffsets(plan.base, reading.value.file).filter((at) => this.isRecipeOffset(at));
    if (moved.length > 0)
      return err(
        cameraError(
          'STALE_PLAN',
          `${plan.label} wurde an der Kamera verändert. Bitte die Vorschau neu laden.`,
        ),
      );
    // Applied to the file just backed up, so what the camera counted since the preview is kept.
    const wanted = this.patch(reading.value, plan.label, plan.target, plan.cameraName);
    if (!wanted.ok) return wanted;
    const wire = await this.pack(wanted.value.file);
    if (!wire.ok) return wire;

    return this.deliver(
      { label: plan.label, file: wanted.value.file, wire: wire.value },
      reading.value,
      backup.value,
      trust.live,
    );
  }

  /** Stores the settings the camera has now. Writes nothing to it. */
  backupNow(): Promise<Result<CameraBackup, CameraError>> {
    return this.alone(async () => {
      this.go('backup');
      const reading = await this.read();
      return reading.ok ? this.store(reading.value, this.reasons.manual) : reading;
    });
  }

  /** Puts a stored Bluetooth backup back, with every setting the camera had then, and stores the state before. */
  restoreBackup(backupId: string): Promise<Result<WriteOutcome, CameraError>> {
    return this.alone(() => this.restoreStored(backupId));
  }

  private async restoreStored(backupId: string): Promise<Result<WriteOutcome, CameraError>> {
    const ready = await this.readyToWrite();
    if (!ready.ok) return ready;
    const wanted = await this.deps.backups.load(backupId);
    if (!wanted?.wire) return err(cameraError('BACKUP_NOT_FOUND', 'Dieses Backup kam nicht über Bluetooth.'));
    this.go('backup');
    const reading = await this.read();
    if (!reading.ok) return reading;
    const { identity } = reading.value;
    if (identity.serialHash !== wanted.camera.serialHash)
      return err(cameraError('OTHER_CAMERA', 'Dieses Backup stammt von einer anderen Kamera.'));
    if (identity.firmware !== normalizeFirmware(wanted.camera.firmware))
      return err(
        cameraError('UNVERIFIED_FIRMWARE', 'Dieses Backup stammt von einer anderen Firmware der Kamera.'),
      );
    const trust = await this.trustOf(reading.value);
    if (trust?.stage !== 'confirmed') return err(notTriedYet());
    const backup = await this.store(reading.value, this.reasons.restore);
    if (!backup.ok) return backup;
    return this.deliver(
      { label: 'Backup', file: wanted.settingsFile, wire: wanted.wire },
      reading.value,
      backup.value,
      trust.live,
    );
  }

  /** Sends a whole file, looks at what the camera has then, and puts `backup` back when it is anything else. */
  private async deliver(
    wanted: Delivery,
    before: Reading,
    backup: CameraBackup,
    live: readonly number[],
  ): Promise<Result<WriteOutcome, CameraError>> {
    const { label } = wanted;
    const operation = this.operation(label, backup);
    await this.deps.journal.begin(operation);
    this.go('write');
    const sent = await this.patiently(() => this.deps.bluetooth.restore(wanted.wire));
    this.go('verify');
    const after = await this.readAgain();
    // Without a look at the camera nothing is certain: the journal stays open and the view offers the way back.
    if (!after.ok) return err(unverified(label, after.error));
    const differences = this.unexpected(wanted.file, after.value.file, live);
    if (differences.length === 0) {
      await this.deps.journal.finish(operation.id);
      return ok({ label, backupId: backup.id });
    }
    if (!sent.ok && this.unexpected(before.file, after.value.file, live).length === 0) {
      await this.deps.journal.finish(operation.id);
      return err(
        cameraError(
          'TRANSFER_FAILED',
          'Die Übertragung ist abgebrochen. Die Kamera hat ihren alten Stand behalten.',
          sent.error.message,
        ),
      );
    }
    const reason = offsetText(differences);
    const back = await this.putBack(backup, live);
    if (!back.ok)
      return err(
        cameraError(
          'ROLLBACK_FAILED',
          `${label} konnte nicht geprüft geschrieben und nicht zurückgesetzt werden. Das Backup liegt bereit: Bitte „Zurückspielen“ wählen.`,
          `${reason} · ${back.error.message}`,
        ),
      );
    await this.deps.journal.finish(operation.id);
    return err(
      cameraError(
        'VERIFY_FAILED_ROLLED_BACK',
        `${label} wurde nicht wie geplant übernommen. Der vorherige Zustand ist wiederhergestellt.`,
        reason,
      ),
    );
  }

  /** Settles an interrupted write: puts the backup made before it back. */
  recover(operationId: string): Promise<Result<WriteOutcome, CameraError>> {
    return this.alone(() => this.settle(operationId));
  }

  private async settle(operationId: string): Promise<Result<WriteOutcome, CameraError>> {
    const operation = (await this.deps.journal.pending()).find((entry) => entry.id === operationId);
    const backup = operation && (await this.deps.backups.load(operation.backupId));
    if (!backup) return err(cameraError('BACKUP_NOT_FOUND', 'Das Backup zu diesem Vorgang fehlt.'));
    const watched = await this.watch();
    if (!watched.ok) return watched;
    const { reading, live } = watched.value;
    if (reading.identity.serialHash !== backup.camera.serialHash)
      return err(cameraError('OTHER_CAMERA', 'Der Vorgang gehört zu einer anderen Kamera.'));
    this.go('write');
    const back = await this.putBack(backup, live);
    if (!back.ok) return back;
    await this.deps.journal.finish(operation.id);
    return ok({ label: operation.target, backupId: backup.id });
  }

  /** "So lassen": the person looked at the camera and keeps its state. */
  async dismiss(operationId: string): Promise<void> {
    await this.deps.journal.finish(operationId);
  }

  /**
   * The way for a new FUREZ. It needs no trial: what is sent is made so that no camera takes it for settings, and the
   * settings as they are now are stored before the first file goes out.
   */
  forUpdate<T>(work: (link: UpdateLink) => Promise<Result<T, CameraError>>): Promise<Result<T, CameraError>> {
    return this.alone(async () => {
      const open = await this.noPending();
      if (!open.ok) return open;
      this.go('backup');
      return work({
        largestFast: LARGEST_FAST_PART,
        largest: LARGEST_PART,
        least: LEAST_PART,
        read: () => this.readForUpdate(),
        offer: async (file, progress, fast) => {
          const wire = await this.pack(file);
          return wire.ok ? this.patiently(() => this.deps.bluetooth.offer(wire.value, progress, fast)) : wire;
        },
      });
    });
  }

  private async readForUpdate(): Promise<Result<UpdateReading, CameraError>> {
    const reading = await this.readAgain();
    if (!reading.ok) return reading;
    const { file, answer, identity } = reading.value;
    if (!this.secured.has(identity.serialHash)) {
      const backup = await this.store(reading.value, this.reasons.update);
      if (!backup.ok) return backup;
      this.secured.add(identity.serialHash);
    }
    return ok({ file, answer });
  }

  private go(step: BluetoothStep): void {
    this.step = step;
    this.deps.step(step);
  }

  /** Hanging up on a busy camera would mean pairing again; it only wants its menu closed. Busy means nothing moved. */
  private async patiently<T>(
    transfer: () => Promise<Result<T, CameraError>>,
  ): Promise<Result<T, CameraError>> {
    let result = await transfer();
    if (result.ok || result.error.kind !== 'CAMERA_BUSY') return result;
    this.deps.step('waiting');
    for (let asked = 0; asked < BUSY_ASKS && !result.ok && result.error.kind === 'CAMERA_BUSY'; asked++) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, this.deps.busyPause ?? BUSY_PAUSE_MS);
      });
      result = await transfer();
    }
    this.deps.step(this.step);
    return result;
  }

  /** One write at a time, whatever the window asks for. */
  private async alone<T>(work: () => Promise<Result<T, CameraError>>): Promise<Result<T, CameraError>> {
    if (this.busy)
      return err(cameraError('OPERATION_PENDING', 'Über Bluetooth läuft gerade schon eine Übertragung.'));
    this.busy = true;
    this.fresh = undefined;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }

  /** Every place that is proven for this body, from all its USB backups. */
  private proven(reading: Reading): ProvenPlaces {
    return provenPlaces(
      this.deps.bankMap,
      reading.usb.map((backup) => ({ file: backup.settingsFile, slots: backup.slots })),
    );
  }

  /** What USB said about C(index + 1), when nothing unproven has moved there since. */
  private knownSettings(reading: Reading, index: number, proven: ProvenPlaces): RecipeSettings | undefined {
    for (const backup of reading.usb) {
      const slot = backup.slots.find((entry) => entry.index === index + 1);
      if (!slot || !sameUnproven(this.deps.bankMap, backup.settingsFile, reading.file, index, proven))
        continue;
      const decoded = decodeSlot(slot.values);
      if (decoded.issues.length === 0) return decoded.settings;
    }
    return undefined;
  }

  /** The proven values from the file, the others from what USB said. */
  private withProven(
    known: RecipeSettings,
    file: RecipeSettings,
    uncertain: readonly SettingsPath[],
  ): RecipeSettings {
    return normalizeSettings({
      ...file,
      grain: uncertain.includes('grain.strength') ? known.grain : file.grain,
      clarity: uncertain.includes('clarity') ? known.clarity : file.clarity,
      color: uncertain.includes('color') ? known.color : file.color,
      sharpness: uncertain.includes('sharpness') ? known.sharpness : file.sharpness,
      shadow: uncertain.includes('shadow') ? known.shadow : file.shadow,
      dynamicRangePriority: uncertain.includes('dynamicRangePriority')
        ? known.dynamicRangePriority
        : file.dynamicRangePriority,
      whiteBalance: uncertain.some((path) => path.startsWith('whiteBalance'))
        ? known.whiteBalance
        : file.whiteBalance,
      monochromaticColor: uncertain.some((path) => path.startsWith('monochromaticColor'))
        ? known.monochromaticColor
        : file.monochromaticColor,
    });
  }

  private patch(
    reading: Reading,
    label: string,
    target: RecipeSettings,
    name: string,
  ): Result<{ file: Uint8Array; kept: SettingsPath[]; unsupported: SettingsPath[] }, CameraError> {
    const fsIndex = this.deps.fsMap.slots.indexOf(label);
    if (fsIndex >= 0) return ok(patchFsSlot(this.deps.fsMap, reading.file, fsIndex, target, { name }));
    const index = this.deps.bankMap.slots.indexOf(label);
    if (index < 0) return err(cameraError('INVALID_PARAMS', `${label} gibt es nicht.`));
    const proven = this.proven(reading);
    const current = this.knownSettings(reading, index, proven);
    const patch = patchBankSlot(this.deps.bankMap, reading.file, index, target, {
      name,
      proven,
      ...(current ? { current } : {}),
    });
    if (patch.blocked.length > 0)
      return err(
        cameraError(
          'UNPROVEN_FIELDS',
          `Nach ${label} geht dieses Rezept noch nicht über Bluetooth. Wo die Kamera ${listed(patch.blocked)} ablegt, ist noch nicht belegt. Über das Kabel geht es, und jedes Übertragen über das Kabel belegt mehr davon.`,
          patch.blocked.join(', '),
        ),
      );
    return ok({ file: patch.file, kept: [], unsupported: [] });
  }

  private plan(
    reading: Reading,
    label: string,
    recipeName: string,
    target: RecipeSettings,
  ): Result<BluetoothPlan, CameraError> {
    const cameraName = cameraSlotName(recipeName);
    const patch = this.patch(reading, label, target, cameraName);
    if (!patch.ok) return patch;
    const { kept, unsupported } = patch.value;
    const base = { id: this.deps.ids.uuid(), label, recipeName, cameraName, target, kept, unsupported };
    const { fsMap, bankMap } = this.deps;
    const fsIndex = fsMap.slots.indexOf(label);
    if (fsIndex >= 0) {
      const slot = readFsSlots(fsMap, reading.file)[fsIndex];
      const currentSettings = slot?.settings ?? target;
      const ignored = new Set<SettingsPath>([...kept, ...unsupported]);
      return ok({
        ...base,
        base: reading.file,
        ...(slot?.name === undefined ? {} : { currentName: slot.name }),
        nameChanges: canNameFsSlots(fsMap, reading.file) && cameraName !== '' && cameraName !== slot?.name,
        turnsOn: slot?.recipeOn === false,
        empty: false,
        currentSettings,
        changes: diffSettings(currentSettings, target).filter((change) => !ignored.has(change.path)),
      });
    }
    const index = bankMap.slots.indexOf(label);
    const proven = this.proven(reading);
    const slot = readBankSlots(bankMap, reading.file, proven)[index];
    const known = this.knownSettings(reading, index, proven);
    const currentSettings =
      slot && known ? this.withProven(known, slot.settings, slot.uncertain) : (slot?.settings ?? target);
    return ok({
      ...base,
      base: reading.file,
      currentName: slot?.name ?? '',
      nameChanges: cameraName !== '' && cameraName !== slot?.name,
      turnsOn: false,
      empty: slot?.empty === true,
      currentSettings,
      changes: diffSettings(currentSettings, target),
    });
  }

  private async readyToWrite(): Promise<Result<true, CameraError>> {
    const open = await this.noPending();
    if (!open.ok) return open;
    return this.stage === 'confirmed' ? ok(true) : err(notTriedYet());
  }

  private async noPending(): Promise<Result<true, CameraError>> {
    if ((await this.deps.journal.pending()).length === 0) return ok(true);
    return err(cameraError('OPERATION_PENDING', 'Ein unterbrochener Vorgang wartet auf eine Entscheidung.'));
  }

  /**
   * Reads the settings file, checks that it is whole and finds the body it belongs to. Whole means: the bridge found the
   * camera's sum over the packed bytes right, and unpacking checks zlib's own sum over the file.
   */
  private async read(): Promise<Result<Reading, CameraError>> {
    const backup = await this.patiently(() => this.deps.bluetooth.backup());
    if (!backup.ok) return backup;
    const { size } = backup.value;
    let { wire } = backup.value;
    const broken = (detail: string): Result<never, CameraError> =>
      err(
        cameraError(
          'TRANSFER_FAILED',
          'Die Einstellungen sind nicht vollständig angekommen. Es wurde nichts geschrieben.',
          detail,
        ),
      );
    const { fsMap } = this.deps;
    let file: Uint8Array;
    try {
      file = await this.deps.compressor.inflate(wire, LARGEST_FILE);
    } catch {
      this.deps.note?.(`Bluetooth file: ${wire.length} bytes, not to be unpacked`);
      return broken('nicht entpackbar');
    }
    const check = checkFsFile(fsMap, file);
    this.deps.note?.(
      `Bluetooth file: ${wire.length} bytes packed, ${file.length} unpacked, ${size} announced${check.ok ? '' : `, refused: ${check.reason}`}`,
    );
    if (!check.ok && size !== file.length) return broken(`${file.length} statt ${size} Bytes`);
    if (!check.ok)
      return err(
        cameraError(
          'INVALID_SETTINGS_FILE',
          'Die Einstellungsdatei hat ein unbekanntes Format.',
          check.detail,
        ),
      );
    const answer = readUpdateAnswer(file);
    if (answer) {
      // Only the app that asked should ever see it: not a backup, a comparison or a file that goes back.
      file = withoutUpdateAnswer(file);
      const packed = await this.pack(file);
      if (!packed.ok) return packed;
      wire = packed.value;
    }
    const usb = await this.usbBackups(file);
    const known = usb[0]?.camera ?? (await this.identityWithoutUsb(file));
    if (!known)
      return err(
        cameraError(
          'NEEDS_USB_BACKUP',
          'Für Bluetooth braucht es zuerst ein Backup über das Kabel. Bitte die Kamera einmal per USB anschließen und „Jetzt sichern“ wählen.',
        ),
      );
    const identity = { ...known, firmware: this.firmware ?? '' };
    const earlier = usb[0] ?? (await this.lastBluetoothBackup(identity));
    if (earlier) this.compareToEarlier(file, earlier);
    return ok({ file, wire, usb, identity, ...(answer ? { answer } : {}) });
  }

  /** Who the body is, from its own file. Only where a USB backup cannot be asked for. */
  private async identityWithoutUsb(file: Uint8Array): Promise<CameraIdentity | undefined> {
    const serial = settingsFileSerial(file);
    if (!this.deps.withoutUsb || serial === '') return undefined;
    return {
      model: this.deps.fsMap.model,
      firmware: this.firmware ?? '',
      serialMasked:
        serial.length > SERIAL_VISIBLE_CHARACTERS ? `…${serial.slice(-SERIAL_VISIBLE_CHARACTERS)}` : '…',
      serialHash: await this.deps.withoutUsb.hasher.sha256(serial),
    };
  }

  private async lastBluetoothBackup(identity: CameraIdentity): Promise<CameraBackup | undefined> {
    const last = (await this.deps.backups.list()).find(
      ({ camera }) =>
        camera.serialHash === identity.serialHash && normalizeFirmware(camera.firmware) === identity.firmware,
    );
    return last && this.deps.backups.load(last.id);
  }

  /**
   * For the log only. The checksum leaves out bytes nobody has mapped, among them what the camera knows about its
   * devices, so a file can be whole and still not add up like the last one.
   */
  private compareToEarlier(file: Uint8Array, { settingsFile, transport }: CameraBackup): void {
    const { excluded } = this.deps.fsMap.checksum;
    const adds = checksumRest(file, excluded) === checksumRest(settingsFile, excluded);
    const offsets = differingOffsets(file, settingsFile);
    const way = transport === 'bluetooth' ? 'over Bluetooth' : 'over the cable';
    this.deps.note?.(
      `Bluetooth file against the newest one ${way}: checksum ${adds ? 'adds up alike' : 'adds up differently'}, ${offsets.length} bytes differ: ${rangesOf(offsets)}`,
    );
  }

  /** Reads twice: what differs without a write is what the camera changes by itself. */
  private async watch(): Promise<Result<{ reading: Reading; live: number[] }, CameraError>> {
    const first = await this.read();
    if (!first.ok) return first;
    const second = await this.read();
    if (!second.ok) return second;
    const live = this.unexpected(first.value.file, second.value.file, []);
    if (live.length <= MAX_LIVE && !live.some((offset) => this.isRecipeOffset(offset)))
      return ok({ reading: second.value, live });
    return err(
      cameraError(
        'TRANSFER_FAILED',
        'Zwei Sicherungen hintereinander sind verschieden. Es wurde nichts geschrieben.',
        offsetText(live),
      ),
    );
  }

  /** Reads once more after a restore; the camera may have dropped the link and needs a moment. */
  private async readAgain(): Promise<Result<Reading, CameraError>> {
    for (let attempt = 1; ; attempt++) {
      const reading = await this.read();
      if (reading.ok || attempt > RECONNECTS || this.cameraId === undefined) return reading;
      await this.deps.bluetooth.connect(this.cameraId);
    }
  }

  /** USB backups of the body this file is from, with the same firmware, newest first. */
  private async usbBackups(file: Uint8Array): Promise<CameraBackup[]> {
    const found: CameraBackup[] = [];
    for (const { id, transport, camera } of await this.deps.backups.list()) {
      if (transport === 'bluetooth' || normalizeFirmware(camera.firmware) !== this.firmware) continue;
      const backup = await this.deps.backups.load(id);
      if (!backup || !checkFsFile(this.deps.fsMap, backup.settingsFile).ok) continue;
      if (isSameBody(file, backup.settingsFile)) found.push(backup);
    }
    return found;
  }

  private async store(reading: Reading, reason: string): Promise<Result<CameraBackup, CameraError>> {
    const backup: CameraBackup = {
      id: this.deps.ids.uuid(),
      createdAt: this.deps.clock.now().toISOString(),
      reason,
      camera: reading.identity,
      settingsFile: reading.file,
      slots: [],
      transport: 'bluetooth',
      wire: reading.wire,
    };
    const failed = (detail: string): Result<never, CameraError> =>
      err(
        cameraError(
          'BACKUP_FAILED',
          'Das Backup konnte nicht gespeichert werden. Es wurde nichts geschrieben.',
          detail,
        ),
      );
    try {
      await this.deps.backups.save(backup);
      // What counts is what can be read back from the disk.
      const kept = await this.deps.backups.load(backup.id);
      if (
        !kept?.wire ||
        differingOffsets(kept.wire, reading.wire).length > 0 ||
        differingOffsets(kept.settingsFile, reading.file).length > 0
      )
        return failed('Zurückgelesenes Backup weicht ab');
    } catch (error) {
      return failed(String(error));
    }
    return ok(backup);
  }

  /** Packs a file for the camera and unpacks it again, to be sure of every byte. */
  private async pack(file: Uint8Array): Promise<Result<Uint8Array, CameraError>> {
    const wire = await this.deps.compressor.deflate(file);
    const back = await this.deps.compressor.inflate(wire, file.length);
    return differingOffsets(file, back).length === 0
      ? ok(wire)
      : err(cameraError('INTERNAL', 'Das Packen der Einstellungen ist fehlgeschlagen.'));
  }

  private async putBack(backup: CameraBackup, live: readonly number[]): Promise<Result<true, CameraError>> {
    const { wire } = backup;
    if (!wire) return err(cameraError('BACKUP_NOT_FOUND', 'Dieses Backup kam nicht über Bluetooth.'));
    const sent = await this.patiently(() => this.deps.bluetooth.restore(wire));
    const after = await this.readAgain();
    if (!after.ok) return err(unverified('das Backup', after.error));
    const differences = this.unexpected(backup.settingsFile, after.value.file, live);
    if (differences.length === 0) return ok(true);
    return sent.ok
      ? err(cameraError('ROLLBACK_FAILED', 'Wiederherstellung unvollständig.', offsetText(differences)))
      : sent;
  }

  private async trustOf(reading: Reading): Promise<BluetoothTrust | undefined> {
    const { serialHash, firmware } = reading.identity;
    return (await this.deps.trust.get()).find(
      (entry) => entry.serialHash === serialHash && entry.firmware === firmware,
    );
  }

  private async remember(
    reading: Reading,
    what: Pick<BluetoothTrust, 'stage' | 'backupId' | 'live'>,
  ): Promise<void> {
    const { serialHash, firmware } = reading.identity;
    const others = (await this.deps.trust.get()).filter((entry) => entry.serialHash !== serialHash);
    await this.deps.trust.set([
      ...others,
      {
        serialHash,
        firmware,
        stage: what.stage,
        backupId: what.backupId,
        live: what.live,
        at: this.deps.clock.now().toISOString(),
      },
    ]);
  }

  private operation(target: string, backup: CameraBackup): PendingOperation {
    return {
      id: this.deps.ids.uuid(),
      kind: 'bluetooth',
      target,
      backupId: backup.id,
      startedAt: this.deps.clock.now().toISOString(),
      camera: backup.camera,
    };
  }

  /** Offsets that differ and should not: not the camera's counters, not what it was seen to change by itself. */
  private unexpected(a: Uint8Array, b: Uint8Array, live: readonly number[]): number[] {
    const { volatile, checksum } = this.deps.fsMap;
    const counters = [
      ...volatile,
      ...(checksum.excluded ?? []),
      [checksum.offset, checksum.offset + 3] as const,
    ];
    return differingOffsets(a, b).filter(
      (offset) =>
        !live.includes(offset) && !counters.some(([first, last]) => offset >= first && offset <= last),
    );
  }

  /** Whether an offset belongs to C1-C7 or FS1-FS3. */
  private isRecipeOffset(offset: number): boolean {
    const { fsMap, bankMap } = this.deps;
    const inSlots = (start: number, step: number, size: number): boolean =>
      fsMap.slots.some((_, slot) => offset >= start + slot * step && offset < start + slot * step + size);
    return (
      isBankOffset(bankMap, offset) ||
      isFsNameOffset(fsMap, offset) ||
      fsMap.fields.some((field) => inSlots(field.offset, field.step, field.size)) ||
      (fsMap.recipeSwitch?.offsets.some((start) => inSlots(start, fsMap.recipeSwitch?.step ?? 1, 1)) ?? false)
    );
  }
}

function notTriedYet(): CameraError {
  return cameraError(
    'NOT_TRIED_YET',
    'Über Bluetooth wird erst geschrieben, wenn die Probe mit dieser Kamera bestanden ist.',
  );
}

/** Sent, and then no look at the camera: nothing is certain until the backup is back or the person looked. */
function unverified(what: string, reason: CameraError): CameraError {
  return cameraError(
    'UNVERIFIED',
    `Ob ${what} richtig angekommen ist, ließ sich nicht prüfen. ${reason.message} Verbinde die Kamera wieder, dann kannst du das Backup zurückspielen.`,
    reason.kind,
  );
}

/** "Schärfe, Klarheit und Körnung" */
function listed(paths: readonly SettingsPath[]): string {
  return new Intl.ListFormat('de-DE').format([...new Set(paths.map((path) => SETTING_NAMES[path]))]);
}

/** For the log: "104-108 1744 f724-f728", neighbours together. */
function rangesOf(offsets: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const offset of offsets) {
    const last = ranges.at(-1);
    if (last && offset - last[1] <= 4) last[1] = offset;
    else ranges.push([offset, offset]);
  }
  const shown = ranges.slice(0, 40).map(([first, last]) => {
    const from = first.toString(16);
    return first === last ? from : `${from}-${last.toString(16)}`;
  });
  return shown.join(' ') + (ranges.length > shown.length ? ' …' : '');
}

/** For the log: which offsets, never their values. */
function offsetText(offsets: readonly number[]): string {
  return `${offsets.length} abweichende Bytes: ${offsets.slice(0, 20).join(', ')}`;
}
