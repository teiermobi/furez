import {
  canNameFsSlots,
  canWriteFs,
  cameraSlotName,
  checkFsFile,
  decodeSlot,
  diffSettings,
  isFsNameOffset,
  err,
  modelsMatch,
  normalizeSettings,
  ok,
  patchFsSlot,
  planRawRestore,
  planSlotWrite,
  readFsSlots,
  readUpdateAnswer,
  unexpectedDifferences,
  verifySlot,
  withoutUpdateAnswer,
  type Clock,
  type FsMap,
  type FsSlot,
  type IdSource,
  type Issue,
  type Recipe,
  type RecipeSettings,
  type Result,
  type SettingChange,
  type SettingsPath,
  type SlotWrite,
} from '@frs/domain';
import { cameraError, type CameraError } from './errors';
import type { UpdateLink, UpdateReading } from './update-service';
import type {
  BackupStore,
  BackupSummary,
  CameraBackup,
  CameraIdentity,
  CameraPort,
  CameraStatus,
  Hasher,
  Journal,
  PendingOperation,
  SlotSnapshot,
} from './ports';

/** Bodies this app knows, with their number of custom slots (C1–C7 on the X-E5, ADR 0001). */
export const SUPPORTED_MODELS: Readonly<Record<string, { customSlots: number }>> = {
  'X-E5': { customSlots: 7 },
};

/**
 * USB-KARTENLESER: the camera shows its card, but not its settings or slots. Measured on the X-E5 (2026-12-12): in
 * this mode it still speaks PTP but leaves the USB-mode property unanswered, so no raw value comes back.
 */
export function inCardReaderMode(usbMode: CameraStatus['usbMode']): boolean {
  return !usbMode.allowsSettingsAccess && (usbMode.raw === undefined || usbMode.raw === null);
}

const SERIAL_VISIBLE_CHARACTERS = 4;
/** Parts of an update over the cable: the most that fits into a settings file. */
const LARGEST_PART = 64 * 1024;
const LEAST_PART = 4 * 1024;

export type Support = { ok: true } | { ok: false; reason: string };

type Need = 'readSlots' | 'readFs' | 'backup' | 'restore' | 'writeSlots' | 'writeFs';

export interface CameraOverview {
  status: CameraStatus;
  identity: CameraIdentity;
  /** Model name of the attached lens, null when the body does not tell (not part of the identity: lenses change). */
  lens: string | null;
  customSlots: Support;
  fsSlots: Support;
  /** The firmware is not on the verified list; writes run only because the person allowed it in the settings. */
  unverifiedFirmware: boolean;
}

export interface CustomSlot {
  index: number;
  label: string;
  name: string;
  settings: RecipeSettings;
  issues: Issue[];
  raw: SlotSnapshot;
}

export interface CustomWritePlan {
  id: string;
  kind: 'customSlot';
  index: number;
  label: string;
  recipeName: string;
  /** Name as the camera will store it (ASCII, 25 characters). */
  cameraName: string;
  current: SlotSnapshot;
  currentSettings: RecipeSettings;
  target: RecipeSettings;
  changes: SettingChange[];
  nameChanges: boolean;
  writes: SlotWrite[];
  camera: CameraIdentity;
}

export interface FsWritePlan {
  id: string;
  kind: 'fsSlot';
  slotIndex: number;
  label: string;
  recipeName: string;
  base: Uint8Array;
  patched: Uint8Array;
  currentSettings: RecipeSettings;
  target: RecipeSettings;
  changes: SettingChange[];
  /** Name left for the interface on the camera (ASCII, 25 characters). */
  cameraName: string;
  /** The name the slot has now. */
  currentName?: string;
  nameChanges: boolean;
  /** The slot only used its film simulation until now; the write turns the recipe on. */
  turnsOn: boolean;
  /** Recipe fields the camera keeps (offset not confirmed, or not in the file). */
  kept: SettingsPath[];
  /** Values the FS file has no code for. */
  unsupported: SettingsPath[];
  camera: CameraIdentity;
}

export type WritePlan = CustomWritePlan | FsWritePlan;

export interface WriteOutcome {
  label: string;
  backupId: string;
  /** The recipe arrived, but the camera did not keep its name. */
  nameLost?: boolean;
}

export interface CameraServiceOptions {
  /** Expert setting: write to firmware that is not on the verified list (backup, read-back and rollback stay). */
  allowUnverifiedFirmware: boolean;
}

export interface CameraServiceDeps {
  camera: CameraPort;
  backups: BackupStore;
  journal: Journal;
  clock: Clock;
  ids: IdSource;
  hasher: Hasher;
  fsMap: FsMap;
  options: () => CameraServiceOptions;
}

/**
 * Reading and writing the camera with the fixed safety sequence of the project plan: check model and firmware,
 * full backup, show the difference, write only what changes, read everything back, restore the backup by itself
 * when anything differs. A journal entry covers the time between first write and confirmed read-back.
 */
export class CameraService {
  private readonly camera: CameraPort;
  /** Bodies whose settings were stored before an update since the app was started. */
  private readonly secured = new Set<string>();

  constructor(private readonly deps: CameraServiceDeps) {
    this.camera = withoutAnswers(deps.camera);
  }

  async overview(): Promise<Result<CameraOverview | undefined, CameraError>> {
    const status = await this.camera.status();
    if (!status.ok) return status;
    if (!status.value) return ok(undefined);
    return ok(await this.describe(status.value));
  }

  async readCustomSlots(): Promise<Result<CustomSlot[], CameraError>> {
    const overview = await this.requireSupport('readSlots');
    if (!overview.ok) return overview;
    const slots = await this.camera.readSlots();
    if (!slots.ok) return slots;
    return ok(slots.value.map(toCustomSlot));
  }

  async readFsSlots(): Promise<Result<FsSlot[], CameraError>> {
    const overview = await this.requireSupport('readFs');
    if (!overview.ok) return overview;
    const file = await this.camera.readSettingsFile();
    if (!file.ok) return file;
    const check = checkFsFile(this.deps.fsMap, file.value);
    if (!check.ok)
      return err(
        cameraError(
          'INVALID_SETTINGS_FILE',
          'Die Einstellungsdatei hat ein unbekanntes Format.',
          check.detail,
        ),
      );
    return ok(readFsSlots(this.deps.fsMap, file.value));
  }

  async prepareCustomWrite(index: number, recipe: Recipe): Promise<Result<CustomWritePlan, CameraError>> {
    const overview = await this.requireSupport('writeSlots');
    if (!overview.ok) return overview;
    const slots = await this.camera.readSlots();
    if (!slots.ok) return slots;
    const current = slots.value.find((slot) => slot.index === index);
    if (!current) return err(cameraError('SLOTS_UNAVAILABLE', `C${index} konnte nicht gelesen werden.`));
    const target = normalizeSettings(recipe.settings);
    const currentSettings = decodeSlot(current.values).settings;
    // The camera takes an empty slot into use with its name, and fills it with the settings of the moment: it needs a name then,
    // and every value.
    const isUnnamed = (current.name ?? '') === '';
    const cameraName = cameraSlotName(recipe.name) || (isUnnamed ? `C${index}` : '');
    return ok({
      id: this.deps.ids.uuid(),
      kind: 'customSlot',
      index,
      label: `C${index}`,
      recipeName: recipe.name,
      cameraName,
      current,
      currentSettings,
      target,
      changes: diffSettings(currentSettings, target),
      nameChanges: cameraName !== '' && cameraName !== (current.name ?? ''),
      writes: planSlotWrite(isUnnamed ? {} : current.values, target),
      camera: overview.value.identity,
    });
  }

  async prepareFsWrite(slotIndex: number, recipe: Recipe): Promise<Result<FsWritePlan, CameraError>> {
    const overview = await this.requireSupport('writeFs');
    if (!overview.ok) return overview;
    const label = this.deps.fsMap.slots[slotIndex];
    if (label === undefined) return err(cameraError('INVALID_PARAMS', `FS${slotIndex + 1} gibt es nicht.`));
    const file = await this.camera.readSettingsFile();
    if (!file.ok) return file;
    const check = checkFsFile(this.deps.fsMap, file.value);
    if (!check.ok)
      return err(
        cameraError(
          'INVALID_SETTINGS_FILE',
          'Die Einstellungsdatei hat ein unbekanntes Format.',
          check.detail,
        ),
      );
    const target = normalizeSettings(recipe.settings);
    const current = readFsSlots(this.deps.fsMap, file.value)[slotIndex];
    const currentSettings = current?.settings ?? target;
    const cameraName = cameraSlotName(recipe.name);
    const patch = patchFsSlot(this.deps.fsMap, file.value, slotIndex, target, { name: cameraName });
    const nameChanges =
      canNameFsSlots(this.deps.fsMap, file.value) && cameraName !== '' && cameraName !== current?.name;
    const ignored = new Set<SettingsPath>([...patch.kept, ...patch.unsupported]);
    return ok({
      id: this.deps.ids.uuid(),
      kind: 'fsSlot',
      slotIndex,
      label,
      recipeName: recipe.name,
      base: file.value,
      patched: patch.file,
      cameraName,
      ...(current?.name === undefined ? {} : { currentName: current.name }),
      nameChanges,
      turnsOn: current?.recipeOn === false,
      currentSettings,
      target,
      changes: diffSettings(currentSettings, target).filter((change) => !ignored.has(change.path)),
      kept: patch.kept,
      unsupported: patch.unsupported,
      camera: overview.value.identity,
    });
  }

  async execute(plan: WritePlan): Promise<Result<WriteOutcome, CameraError>> {
    return plan.kind === 'customSlot' ? this.executeCustomWrite(plan) : this.executeFsWrite(plan);
  }

  async backupNow(reason: string): Promise<Result<BackupSummary, CameraError>> {
    const overview = await this.requireSupport('backup');
    if (!overview.ok) return overview;
    const backup = await this.takeBackup(overview.value.identity, reason);
    if (!backup.ok) return backup;
    return ok(summarize(backup.value));
  }

  async listBackups(): Promise<BackupSummary[]> {
    return this.deps.backups.list();
  }

  /** Puts a whole backup back on the camera (all settings, C1–C7 and FS1–FS3). */
  async restoreBackup(backupId: string): Promise<Result<WriteOutcome, CameraError>> {
    const backup = await this.deps.backups.load(backupId);
    if (!backup) return err(cameraError('BACKUP_NOT_FOUND', 'Dieses Backup gibt es nicht mehr.'));
    if (backup.transport === 'bluetooth')
      return err(
        cameraError(
          'INVALID_PARAMS',
          'Dieses Backup kam über Bluetooth. Zurückspielen geht nur mit einem Backup, das über das Kabel gemacht wurde.',
        ),
      );
    const overview = await this.requireSupport('restore');
    if (!overview.ok) return overview;
    if (overview.value.identity.serialHash !== backup.camera.serialHash) {
      return err(cameraError('OTHER_CAMERA', 'Dieses Backup stammt von einer anderen Kamera.'));
    }
    const safety = await this.takeBackup(
      overview.value.identity,
      `Vor dem Zurückspielen des Backups vom ${germanDateTime(backup.createdAt)}`,
    );
    if (!safety.ok) return safety;
    const operation = this.operation('restore', backup.createdAt, safety.value.id, overview.value.identity);
    await this.deps.journal.begin(operation);
    const restored = await this.camera.restoreSettingsFile(backup.settingsFile);
    if (!restored.ok) return restored;
    const differences = unexpectedDifferences(this.deps.fsMap, backup.settingsFile, restored.value.after);
    if (differences.length > 0) {
      return err(
        cameraError(
          'ROLLBACK_FAILED',
          'Die Kamera meldet nach der Wiederherstellung andere Werte. Bitte das Backup erneut einspielen.',
          `Abweichende Offsets: ${differences.slice(0, 20).join(', ')}`,
        ),
      );
    }
    await this.deps.journal.finish(operation.id);
    return ok({ label: 'Alle Einstellungen', backupId: safety.value.id });
  }

  async pendingOperations(): Promise<PendingOperation[]> {
    return this.deps.journal.pending();
  }

  /** "Unvollständiger Vorgang – Backup wiederherstellen?" → yes. */
  async recover(operationId: string): Promise<Result<WriteOutcome, CameraError>> {
    const operation = (await this.deps.journal.pending()).find((entry) => entry.id === operationId);
    if (!operation) return err(cameraError('BACKUP_NOT_FOUND', 'Dieser Vorgang ist bereits abgeschlossen.'));
    const backup = await this.deps.backups.load(operation.backupId);
    if (!backup) return err(cameraError('BACKUP_NOT_FOUND', 'Das Backup zu diesem Vorgang fehlt.'));
    const status = await this.camera.status();
    if (!status.ok) return status;
    if (!status.value) return err(cameraError('NO_CAMERA', 'Keine Kamera verbunden.'));
    const identity = await this.identity(status.value);
    if (identity.serialHash !== operation.camera.serialHash) {
      return err(
        cameraError('OTHER_CAMERA', 'Bitte die Kamera anschließen, an der der Vorgang unterbrochen wurde.'),
      );
    }
    const restored =
      operation.kind === 'customSlot'
        ? await this.restoreSlot(backup, operation.target)
        : await this.restoreFile(backup);
    if (!restored.ok) return restored;
    await this.deps.journal.finish(operation.id);
    return ok({ label: operation.target, backupId: backup.id });
  }

  /** "Nein, so lassen": the person checked the camera and keeps its state. */
  async dismiss(operationId: string): Promise<void> {
    await this.deps.journal.finish(operationId);
  }

  /**
   * The way for a new FUREZ. What is sent is made so that no camera takes it for settings, and the settings as they are
   * now are stored before the first file goes out.
   */
  async forUpdate<T>(
    work: (link: UpdateLink) => Promise<Result<T, CameraError>>,
  ): Promise<Result<T, CameraError>> {
    const overview = await this.requireSupport('restore');
    if (!overview.ok) return overview;
    const { identity, unverifiedFirmware, status } = overview.value;
    // FUREZ is made for this firmware alone, whatever the settings of the app allow for recipes.
    if (unverifiedFirmware)
      return err(
        cameraError(
          'UNVERIFIED_FIRMWARE',
          `Die Firmware ${status.firmware} ist für das Schreiben noch nicht geprüft.`,
        ),
      );
    if ((await this.deps.journal.pending()).length > 0)
      return err(
        cameraError('OPERATION_PENDING', 'Ein unterbrochener Vorgang wartet auf eine Entscheidung.'),
      );
    if (!this.secured.has(identity.serialHash)) {
      const backup = await this.takeBackup(identity, 'Vor dem Aktualisieren von FUREZ');
      if (!backup.ok) return backup;
      this.secured.add(identity.serialHash);
    }
    return work({
      largestFast: LARGEST_PART,
      largest: LARGEST_PART,
      least: LEAST_PART,
      read: () => this.readForUpdate(),
      offer: (file) => this.camera.offerSettingsFile(file),
    });
  }

  private async readForUpdate(): Promise<Result<UpdateReading, CameraError>> {
    // The answer is only here: everything else in this class reads past it.
    const file = await this.deps.camera.readSettingsFile();
    if (!file.ok) return file;
    const check = checkFsFile(this.deps.fsMap, file.value);
    if (!check.ok)
      return err(
        cameraError(
          'INVALID_SETTINGS_FILE',
          'Die Einstellungsdatei hat ein unbekanntes Format.',
          check.detail,
        ),
      );
    return ok({ file: withoutUpdateAnswer(file.value), answer: readUpdateAnswer(file.value) });
  }

  private async executeCustomWrite(plan: CustomWritePlan): Promise<Result<WriteOutcome, CameraError>> {
    const ready = await this.readyToWrite(plan);
    if (!ready.ok) return ready;
    const backup = await this.takeBackup(ready.value, `Vor dem Schreiben von ${plan.label}`);
    if (!backup.ok) return backup;
    const before = backup.value.slots.find((slot) => slot.index === plan.index);
    if (!before || !sameRaw(before, plan.current)) {
      return err(
        cameraError(
          'STALE_PLAN',
          `${plan.label} wurde an der Kamera verändert. Bitte die Vorschau neu laden.`,
        ),
      );
    }
    const operation = this.operation('customSlot', plan.label, backup.value.id, ready.value);
    await this.deps.journal.begin(operation);

    const written = await this.camera.writeSlot(
      plan.index,
      plan.writes,
      plan.nameChanges ? plan.cameraName : undefined,
    );
    if (!written.ok) {
      if (written.error.kind === 'DISCONNECTED' || written.error.kind === 'NO_CAMERA') return written;
      return this.rollBackSlot(operation, before, written.error.message);
    }
    const mismatches = verifySlot(plan.target, written.value.after.values);
    const nameWrong = plan.nameChanges && written.value.after.name !== plan.cameraName;
    if (written.value.completed && mismatches.length === 0 && !nameWrong) {
      await this.deps.journal.finish(operation.id);
      return ok({ label: plan.label, backupId: backup.value.id });
    }
    const refused = written.value.results.find((result) => !result.accepted);
    const detail = refused
      ? `Die Kamera hat ${refused.code} = ${refused.value} abgelehnt (${refused.response}).`
      : `Abweichend nach dem Lesen: ${mismatches.map((change) => change.path).join(', ') || 'Name'}`;
    return this.rollBackSlot(operation, before, detail, written.value.after);
  }

  private async rollBackSlot(
    operation: PendingOperation,
    before: SlotSnapshot,
    reason: string,
    after?: SlotSnapshot,
  ): Promise<Result<never, CameraError>> {
    let current = after;
    if (!current) {
      const slots = await this.camera.readSlots();
      current = slots.ok ? slots.value.find((slot) => slot.index === before.index) : undefined;
    }
    const restored = await this.writeBack(
      before,
      current ?? { index: before.index, values: {}, refused: {} },
    );
    if (!restored.ok) {
      return err(
        cameraError(
          'ROLLBACK_FAILED',
          `${operation.target} konnte nicht geprüft geschrieben und nicht zurückgesetzt werden. Beim nächsten Verbinden bietet die App die Wiederherstellung an.`,
          `${reason} · ${restored.error.message}`,
        ),
      );
    }
    await this.deps.journal.finish(operation.id);
    return err(
      cameraError(
        'VERIFY_FAILED_ROLLED_BACK',
        `${operation.target} wurde nicht wie geplant übernommen. Der vorherige Zustand ist wiederhergestellt.`,
        reason,
      ),
    );
  }

  private async writeBack(
    original: SlotSnapshot,
    current: SlotSnapshot,
  ): Promise<Result<SlotSnapshot, CameraError>> {
    const writes = planRawRestore(current.values, original.values);
    const name = (original.name ?? '') === (current.name ?? '') ? undefined : (original.name ?? '');
    if (writes.length === 0 && name === undefined) return ok(current);
    const written = await this.camera.writeSlot(original.index, writes, name);
    if (!written.ok) return written;
    const left = planRawRestore(written.value.after.values, original.values).filter(
      (write) => written.value.after.values[write.code] !== write.value,
    );
    if (!written.value.completed || left.length > 0) {
      return err(
        cameraError(
          'ROLLBACK_FAILED',
          'Zurücksetzen unvollständig.',
          left.map((write) => write.code).join(', '),
        ),
      );
    }
    return ok(written.value.after);
  }

  private async executeFsWrite(plan: FsWritePlan): Promise<Result<WriteOutcome, CameraError>> {
    const ready = await this.readyToWrite(plan);
    if (!ready.ok) return ready;
    const backup = await this.takeBackup(ready.value, `Vor dem Schreiben von ${plan.label}`);
    if (!backup.ok) return backup;
    if (!sameBytes(backup.value.settingsFile, plan.base, this.deps.fsMap)) {
      return err(
        cameraError(
          'STALE_PLAN',
          `${plan.label} wurde an der Kamera verändert. Bitte die Vorschau neu laden.`,
        ),
      );
    }
    const operation = this.operation('fsSlot', plan.label, backup.value.id, ready.value);
    await this.deps.journal.begin(operation);

    // The patch is applied to the file just backed up, so camera bookkeeping since the preview is kept.
    const patched = patchFsSlot(this.deps.fsMap, backup.value.settingsFile, plan.slotIndex, plan.target, {
      name: plan.cameraName,
    }).file;
    const restored = await this.camera.restoreSettingsFile(patched);
    if (!restored.ok) {
      if (restored.error.kind === 'DISCONNECTED' || restored.error.kind === 'NO_CAMERA') return restored;
      return this.rollBackFile(operation, backup.value, restored.error.message);
    }
    const differences = unexpectedDifferences(this.deps.fsMap, patched, restored.value.after);
    const nameLost = differences.some((offset) => isFsNameOffset(this.deps.fsMap, offset));
    if (differences.every((offset) => isFsNameOffset(this.deps.fsMap, offset))) {
      await this.deps.journal.finish(operation.id);
      return ok({ label: plan.label, backupId: backup.value.id, ...(nameLost ? { nameLost } : {}) });
    }
    return this.rollBackFile(
      operation,
      backup.value,
      `Abweichende Offsets: ${differences.slice(0, 20).join(', ')}`,
    );
  }

  private async rollBackFile(
    operation: PendingOperation,
    backup: CameraBackup,
    reason: string,
  ): Promise<Result<never, CameraError>> {
    const restored = await this.restoreFile(backup);
    if (!restored.ok) {
      return err(
        cameraError(
          'ROLLBACK_FAILED',
          `${operation.target} konnte nicht geprüft geschrieben und nicht zurückgesetzt werden. Beim nächsten Verbinden bietet die App die Wiederherstellung an.`,
          `${reason} · ${restored.error.message}`,
        ),
      );
    }
    await this.deps.journal.finish(operation.id);
    return err(
      cameraError(
        'VERIFY_FAILED_ROLLED_BACK',
        `${operation.target} wurde nicht wie geplant übernommen. Der vorherige Zustand ist wiederhergestellt.`,
        reason,
      ),
    );
  }

  private async restoreFile(backup: CameraBackup): Promise<Result<true, CameraError>> {
    const restored = await this.camera.restoreSettingsFile(backup.settingsFile);
    if (!restored.ok) return restored;
    const differences = unexpectedDifferences(this.deps.fsMap, backup.settingsFile, restored.value.after);
    if (differences.length > 0) {
      return err(
        cameraError(
          'ROLLBACK_FAILED',
          'Wiederherstellung unvollständig.',
          differences.slice(0, 20).join(', '),
        ),
      );
    }
    return ok(true);
  }

  private async restoreSlot(backup: CameraBackup, label: string): Promise<Result<true, CameraError>> {
    const index = Number(label.replace(/^C/, ''));
    const original = backup.slots.find((slot) => slot.index === index);
    if (!original) return this.restoreFile(backup);
    const slots = await this.camera.readSlots();
    if (!slots.ok) return slots;
    const current = slots.value.find((slot) => slot.index === index) ?? { index, values: {}, refused: {} };
    const restored = await this.writeBack(original, current);
    return restored.ok ? ok(true) : restored;
  }

  private async readyToWrite(plan: WritePlan): Promise<Result<CameraIdentity, CameraError>> {
    const overview = await this.requireSupport(plan.kind === 'customSlot' ? 'writeSlots' : 'writeFs');
    if (!overview.ok) return overview;
    if (overview.value.identity.serialHash !== plan.camera.serialHash) {
      return err(
        cameraError(
          'OTHER_CAMERA',
          'Inzwischen ist eine andere Kamera verbunden. Bitte die Vorschau neu laden.',
        ),
      );
    }
    if ((await this.deps.journal.pending()).length > 0) {
      return err(
        cameraError('OPERATION_PENDING', 'Ein unterbrochener Vorgang wartet auf eine Entscheidung.'),
      );
    }
    return ok(overview.value.identity);
  }

  private async takeBackup(
    identity: CameraIdentity,
    reason: string,
  ): Promise<Result<CameraBackup, CameraError>> {
    const file = await this.camera.readSettingsFile();
    if (!file.ok) {
      return err(
        cameraError(
          'BACKUP_FAILED',
          'Das Backup konnte nicht gelesen werden. Es wurde nichts geschrieben.',
          file.error.message,
        ),
      );
    }
    const slots = await this.camera.readSlots();
    if (!slots.ok) {
      return err(
        cameraError(
          'BACKUP_FAILED',
          'Das Backup konnte nicht gelesen werden. Es wurde nichts geschrieben.',
          slots.error.message,
        ),
      );
    }
    const backup: CameraBackup = {
      id: this.deps.ids.uuid(),
      createdAt: this.deps.clock.now().toISOString(),
      reason,
      camera: identity,
      settingsFile: file.value,
      slots: slots.value,
      transport: 'usb',
    };
    try {
      await this.deps.backups.save(backup);
    } catch (error) {
      return err(
        cameraError(
          'BACKUP_FAILED',
          'Das Backup konnte nicht gespeichert werden. Es wurde nichts geschrieben.',
          String(error),
        ),
      );
    }
    return ok(backup);
  }

  private operation(
    kind: PendingOperation['kind'],
    target: string,
    backupId: string,
    camera: CameraIdentity,
  ): PendingOperation {
    return {
      id: this.deps.ids.uuid(),
      kind,
      target,
      backupId,
      startedAt: this.deps.clock.now().toISOString(),
      camera,
    };
  }

  /** Connected, right USB mode, known model, and what `need` asks for. Reading never changes the camera. */
  private async requireSupport(need: Need): Promise<Result<CameraOverview, CameraError>> {
    const status = await this.camera.status();
    if (!status.ok) return status;
    const camera = status.value;
    if (!camera) return err(cameraError('NO_CAMERA', 'Keine Kamera verbunden.'));
    if (!camera.usbMode.allowsSettingsAccess) {
      return err(
        cameraError(
          'WRONG_USB_MODE',
          'Bitte an der Kamera den Verbindungsmodus „USB RAW-KONV./SICHER.“ wählen.',
          camera.usbMode.label,
        ),
      );
    }
    if (!(camera.model in SUPPORTED_MODELS)) {
      return err(cameraError('UNSUPPORTED_CAMERA', `Die ${camera.model} wird noch nicht unterstützt.`));
    }
    const overview = await this.describe(camera);
    const refuse = (support: Support): Result<never, CameraError> | undefined => {
      if (support.ok) return undefined;
      const kind = support.reason.includes('Firmware') ? 'UNVERIFIED_FIRMWARE' : 'UNSUPPORTED_CAMERA';
      return err(cameraError(kind, support.reason));
    };
    const noSlots = cameraError(
      'UNSUPPORTED_CAMERA',
      'Die Kamera bietet die C-Speicherplätze über USB nicht an.',
    );
    const noFile = cameraError(
      'UNSUPPORTED_CAMERA',
      'Die Kamera bietet die Einstellungsdatei über USB nicht an.',
    );
    switch (need) {
      case 'readSlots':
        return camera.advertisesSlotSelector ? ok(overview) : err(noSlots);
      case 'readFs':
        if (!modelsMatch(camera.model, this.deps.fsMap.model))
          return refuse(overview.fsSlots) ?? ok(overview);
        return camera.advertisesObjectTransfer ? ok(overview) : err(noFile);
      case 'backup':
      case 'restore':
        if (!camera.advertisesSlotSelector) return err(noSlots);
        return camera.advertisesObjectTransfer ? ok(overview) : err(noFile);
      case 'writeSlots':
        return refuse(overview.customSlots) ?? ok(overview);
      case 'writeFs':
        return refuse(overview.fsSlots) ?? refuse(overview.customSlots) ?? ok(overview);
    }
  }

  private async describe(status: CameraStatus): Promise<CameraOverview> {
    const identity = await this.identity(status);
    const { fsMap } = this.deps;
    const allowUnverified = this.deps.options().allowUnverifiedFirmware;
    const verified =
      canWriteFs(fsMap, normalizeFirmware(status.firmware)) || canWriteFs(fsMap, status.firmware);
    const known = status.model in SUPPORTED_MODELS;
    const firmwareReason = `Die Firmware ${status.firmware} ist für das Schreiben noch nicht geprüft.`;
    const customSlots: Support = !known
      ? { ok: false, reason: `Die ${status.model} wird noch nicht unterstützt.` }
      : !status.advertisesSlotSelector
        ? { ok: false, reason: 'Die Kamera bietet die C-Speicherplätze über USB nicht an.' }
        : !verified && !allowUnverified
          ? { ok: false, reason: firmwareReason }
          : { ok: true };
    const fsSlots: Support = !modelsMatch(status.model, fsMap.model)
      ? { ok: false, reason: `Für die ${status.model} ist die Lage der FS-Speicherplätze nicht bekannt.` }
      : !status.advertisesObjectTransfer
        ? { ok: false, reason: 'Die Kamera bietet die Einstellungsdatei über USB nicht an.' }
        : !verified && !allowUnverified
          ? { ok: false, reason: firmwareReason }
          : { ok: true };
    return {
      status,
      identity,
      lens: lensName(status.lens),
      customSlots,
      fsSlots,
      unverifiedFirmware: !verified,
    };
  }

  private async identity(status: CameraStatus): Promise<CameraIdentity> {
    const serial = status.serialNumber.trim();
    return {
      model: status.model,
      firmware: status.firmware,
      serialMasked:
        serial.length > SERIAL_VISIBLE_CHARACTERS ? `…${serial.slice(-SERIAL_VISIBLE_CHARACTERS)}` : '…',
      serialHash: await this.deps.hasher.sha256(serial),
    };
  }
}

/**
 * The lens name as the bridge reported it, or null. The bridge already cuts the serial number away; this second
 * gate drops anything that still looks like more than a name: a comma (the bridge's field separator), a run of four
 * digits (no focal length or aperture has one), non-printable or overlong text.
 */
export function lensName(lens: string | null | undefined): string | null {
  const name = lens?.trim() ?? '';
  return /^[\x20-\x7E]{1,48}$/.test(name) && !name.includes(',') && !/\d{4}/.test(name) ? name : null;
}

/** Settings as the camera has them, without what it says about an update: nothing kept, compared or sent holds that. */
function withoutAnswers(camera: CameraPort): CameraPort {
  return {
    status: () => camera.status(),
    readSlots: () => camera.readSlots(),
    writeSlot: (index, writes, name) => camera.writeSlot(index, writes, name),
    offerSettingsFile: (file) => camera.offerSettingsFile(file),
    readSettingsFile: async () => {
      const file = await camera.readSettingsFile();
      return file.ok ? ok(withoutUpdateAnswer(file.value)) : file;
    },
    restoreSettingsFile: async (file) => {
      const report = await camera.restoreSettingsFile(withoutUpdateAnswer(file));
      if (!report.ok) return report;
      const { before, after } = report.value;
      return ok({ before: withoutUpdateAnswer(before), after: withoutUpdateAnswer(after) });
    },
  };
}

/** "1.12.0", "Ver1.12", "01.12" (as over Bluetooth) → "1.12". */
export function normalizeFirmware(firmware: string): string {
  return /0*(\d+)\.(\d+)/.exec(firmware)?.slice(1, 3).join('.') ?? firmware.trim();
}

function toCustomSlot(snapshot: SlotSnapshot): CustomSlot {
  const decoded = decodeSlot(snapshot.values);
  const issues = [
    ...decoded.issues,
    ...Object.entries(snapshot.refused).map(([code, response]) => ({
      where: code,
      message: 'Die Kamera hat das Lesen abgelehnt',
      found: response,
    })),
  ];
  return {
    index: snapshot.index,
    label: `C${snapshot.index}`,
    name: snapshot.name ?? '',
    settings: decoded.settings,
    issues,
    raw: snapshot,
  };
}

function summarize(backup: CameraBackup): BackupSummary {
  return {
    id: backup.id,
    createdAt: backup.createdAt,
    reason: backup.reason,
    camera: backup.camera,
    size: backup.settingsFile.length,
    ...(backup.transport ? { transport: backup.transport } : {}),
  };
}

function sameRaw(a: SlotSnapshot, b: SlotSnapshot): boolean {
  const codes = new Set([...Object.keys(a.values), ...Object.keys(b.values)]);
  return (a.name ?? '') === (b.name ?? '') && [...codes].every((code) => a.values[code] === b.values[code]);
}

/** Same settings file apart from the camera's own bookkeeping bytes. */
function sameBytes(a: Uint8Array, b: Uint8Array, map: FsMap): boolean {
  return a.length === b.length && unexpectedDifferences(map, a, b).length === 0;
}

const GERMAN_DATE_TIME = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

/** "11.12.2026, 14:05" for backup reasons a person reads. */
function germanDateTime(iso: string): string {
  return GERMAN_DATE_TIME.format(new Date(iso));
}
