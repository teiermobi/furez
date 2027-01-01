import { describe, expect, it } from 'vitest';
import {
  applyEdits,
  DEFAULT_SETTINGS,
  parseFsMap,
  readFsSlots,
  SLOT_PROPERTY,
  verifySlot,
  type FsMap,
  type Recipe,
  type RecipeSettings,
} from '@frs/domain';
import mapJson from '../../domain/maps/fs-map.x-e5.json';
import {
  CameraService,
  inCardReaderMode,
  lensName,
  normalizeFirmware,
  type CustomWritePlan,
  type FsWritePlan,
} from './camera-service';
import { MemoryBackupStore, MemoryJournal, MemoryRecipeStore, webCryptoHasher } from './memory';
import { SimulatedCamera } from './simulator';
import { LibraryService } from './library-service';

const map: FsMap = parseFsMap(mapJson);

let counter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
const clock = { now: () => new Date('2026-12-11T10:00:00.000Z') };

function setupDeps(allowUnverifiedFirmware = false) {
  return {
    backups: new MemoryBackupStore(),
    journal: new MemoryJournal(),
    clock,
    ids,
    hasher: webCryptoHasher,
    fsMap: map,
    options: () => ({ allowUnverifiedFirmware }),
  };
}

function setup(options: { firmware?: string; allowUnverifiedFirmware?: boolean } = {}) {
  const camera = new SimulatedCamera(options.firmware ? { map, firmware: options.firmware } : { map });
  const deps = setupDeps(options.allowUnverifiedFirmware);
  const service = new CameraService({ camera, ...deps });
  const library = new LibraryService({ store: new MemoryRecipeStore(), clock, ids });
  return { camera, backups: deps.backups, journal: deps.journal, service, library };
}

function recipe(library: LibraryService, name: string, settings: Partial<RecipeSettings>): Recipe {
  return library.create({ name, settings: { ...structuredClone(DEFAULT_SETTINGS), ...settings } });
}

async function customPlan(service: CameraService, index: number, target: Recipe): Promise<CustomWritePlan> {
  const plan = await service.prepareCustomWrite(index, target);
  if (!plan.ok) throw new Error(plan.error.message);
  return plan.value;
}

/** A camera whose slots have never been used. */
function emptySlots() {
  const starter = { ...recipe(setup().library, 'X', {}), name: '' };
  const deps = setupDeps();
  const camera = new SimulatedCamera({ map, starters: [starter] });
  return { ...setup(), camera, service: new CameraService({ camera, ...deps }) };
}

async function fsPlan(service: CameraService, index: number, target: Recipe): Promise<FsWritePlan> {
  const plan = await service.prepareFsWrite(index, target);
  if (!plan.ok) throw new Error(plan.error.message);
  return plan.value;
}

describe('overview', () => {
  it('reports a supported X-E5 without exposing the serial number', async () => {
    const { service } = setup();
    const overview = await service.overview();
    expect(overview.ok && overview.value?.customSlots).toEqual({ ok: true });
    expect(overview.ok && overview.value?.fsSlots).toEqual({ ok: true });
    expect(overview.ok && overview.value?.identity.serialMasked).toBe('…XE50');
    expect(JSON.stringify(overview.ok && overview.value?.identity)).not.toContain('5AB12345');
  });

  it('reports the lens name, or null when the body does not tell', async () => {
    const named = new CameraService({
      ...setupDeps(),
      camera: new SimulatedCamera({ map, lens: 'XF23mmF2.8 R WR' }),
    });
    const overview = await named.overview();
    expect(overview.ok && overview.value?.lens).toBe('XF23mmF2.8 R WR');

    const without = await setup().service.overview();
    expect(without.ok && without.value?.lens).toBeNull();
  });

  it('lets only a plain lens name through', () => {
    expect(lensName(' XF16-80mmF4 R OIS WR ')).toBe('XF16-80mmF4 R OIS WR');
    expect(lensName(undefined)).toBeNull();
    expect(lensName(null)).toBeNull();
    expect(lensName('')).toBeNull();
    // Made-up serial-like values: never passed on.
    expect(lensName('LX901A,XF23mmF2.8 R WR,98765432')).toBeNull();
    expect(lensName('XF23mmF2.8 R WR 98765432')).toBeNull();
    expect(lensName('XF23mmF2.8\nR')).toBeNull();
    expect(lensName('X'.repeat(49))).toBeNull();
  });

  it('reports no camera', async () => {
    const { service, camera } = setup();
    camera.plug(false);
    expect(await service.overview()).toEqual({ ok: true, value: undefined });
  });

  it('blocks writes on unverified firmware unless the person allowed it', async () => {
    const blocked = setup({ firmware: '9.99' });
    const overview = await blocked.service.overview();
    expect(overview.ok && overview.value?.customSlots.ok).toBe(false);
    const plan = await blocked.service.prepareCustomWrite(1, recipe(blocked.library, 'X', {}));
    expect(!plan.ok && plan.error.kind).toBe('UNVERIFIED_FIRMWARE');
    // Reading stays possible.
    expect((await blocked.service.readCustomSlots()).ok).toBe(true);

    const allowed = setup({ firmware: '9.99', allowUnverifiedFirmware: true });
    const allowedOverview = await allowed.service.overview();
    expect(allowedOverview.ok && allowedOverview.value?.unverifiedFirmware).toBe(true);
    expect((await allowed.service.prepareCustomWrite(1, recipe(allowed.library, 'X', {}))).ok).toBe(true);
  });

  it('normalises firmware strings', () => {
    expect(normalizeFirmware('1.12.0')).toBe('1.12');
    expect(normalizeFirmware('Ver1.12')).toBe('1.12');
    expect(normalizeFirmware('unknown')).toBe('unknown');
  });
});

describe('custom slots C1–C7', () => {
  it('reads all seven slots as recipes', async () => {
    const { service } = setup();
    const slots = await service.readCustomSlots();
    expect(slots.ok && slots.value.map((slot) => slot.label)).toEqual([
      'C1',
      'C2',
      'C3',
      'C4',
      'C5',
      'C6',
      'C7',
    ]);
    expect(slots.ok && slots.value[0]?.settings.filmSimulation).toBe('classicChrome');
    expect(slots.ok && slots.value[0]?.name).toBe('Stadt am Tag');
  });

  it('writes a recipe with backup, only changed values, name last, and confirms by reading back', async () => {
    const { service, library, camera, backups, journal } = setup();
    const target = recipe(library, 'Grüner Tee', { filmSimulation: 'classicNeg', sharpness: 2, color: 3 });
    const plan = await customPlan(service, 1, target);
    expect(plan.cameraName).toBe('Gruener Tee');
    expect(plan.changes.map((change) => change.path)).toContain('sharpness');
    expect(plan.writes.length).toBeLessThan(18);

    const outcome = await service.execute(plan);
    expect(outcome).toEqual({ ok: true, value: { label: 'C1', backupId: expect.any(String) as string } });
    expect(backups.backups).toHaveLength(1);
    expect(backups.backups[0]?.reason).toBe('Vor dem Schreiben von C1');
    expect(await journal.pending()).toEqual([]);
    const slots = await service.readCustomSlots();
    expect(slots.ok && slots.value[0]?.settings.sharpness).toBe(2);
    expect(slots.ok && slots.value[0]?.name).toBe('Gruener Tee');
    expect(camera.calls.filter((call) => call.startsWith('writeSlot'))).toEqual(['writeSlot C1']);
  });

  it('fills an empty slot, whatever the camera puts there when it takes it into use', async () => {
    const { service, library, camera } = emptySlots();
    // Nothing but the clarity differs from what such a slot seems to hold.
    const plan = await customPlan(service, 3, recipe(library, '日本', { clarity: 2 }));
    expect(plan).toMatchObject({ cameraName: 'C3', nameChanges: true });
    expect(await service.execute(plan)).toMatchObject({ ok: true });
    const slots = await camera.readSlots();
    const written = slots.ok ? slots.value[2] : undefined;
    expect(written?.name).toBe('C3');
    expect(verifySlot(plan.target, written?.values ?? {})).toEqual([]);
    expect(plan.writes.length).toBeGreaterThan(10);
  });

  it('rolls back when the camera refuses a value and says so', async () => {
    const { service, library, camera, journal } = setup();
    const before = await service.readCustomSlots();
    const target = recipe(library, 'Abgelehnt', { filmSimulation: 'velvia', sharpness: 3 });
    const plan = await customPlan(service, 2, target);
    camera.faults.refuseCode = SLOT_PROPERTY.sharpness;
    const outcome = await service.execute(plan);
    expect(!outcome.ok && outcome.error.kind).toBe('VERIFY_FAILED_ROLLED_BACK');
    expect(!outcome.ok && outcome.error.detail).toContain('0xD1A0');
    camera.faults = {};
    const after = await service.readCustomSlots();
    expect(after.ok && after.value[1]).toEqual(before.ok && before.value[1]);
    expect(await journal.pending()).toEqual([]);
  });

  it('refuses to write over a slot that changed since the preview', async () => {
    const { service, library, camera } = setup();
    const plan = await customPlan(service, 3, recipe(library, 'A', { sharpness: 1 }));
    await camera.writeSlot(3, [{ code: SLOT_PROPERTY.clarity, value: 20 }]);
    const outcome = await service.execute(plan);
    expect(!outcome.ok && outcome.error.kind).toBe('STALE_PLAN');
  });

  it('writes nothing when the backup cannot be read', async () => {
    const { service, library, camera } = setup();
    const plan = await customPlan(service, 1, recipe(library, 'A', { sharpness: 1 }));
    camera.faults.failDownload = 'TIMEOUT';
    const outcome = await service.execute(plan);
    expect(!outcome.ok && outcome.error.kind).toBe('BACKUP_FAILED');
    expect(camera.calls).not.toContain('writeSlot C1');
  });

  it('leaves a journal entry when the cable is pulled mid-write and recovers on the next connect', async () => {
    const { service, library, camera } = setup();
    const before = await service.readCustomSlots();
    const plan = await customPlan(
      service,
      4,
      recipe(library, 'Halb', { filmSimulation: 'provia', color: 4, sharpness: 4 }),
    );
    camera.faults.disconnectAfterWrites = 2;
    const outcome = await service.execute(plan);
    expect(!outcome.ok && outcome.error.kind).toBe('DISCONNECTED');

    camera.faults = {};
    camera.plug(true);
    const pending = await service.pendingOperations();
    expect(pending.map((operation) => operation.target)).toEqual(['C4']);
    // Further writes wait for a decision.
    const blocked = await service.execute(await customPlan(service, 1, recipe(library, 'B', {})));
    expect(!blocked.ok && blocked.error.kind).toBe('OPERATION_PENDING');

    const recovered = await service.recover(pending[0]!.id);
    expect(recovered.ok).toBe(true);
    const after = await service.readCustomSlots();
    expect(after.ok && after.value[3]?.raw.values).toEqual(before.ok && before.value[3]?.raw.values);
    expect(await service.pendingOperations()).toEqual([]);
  });

  it('can dismiss a pending operation', async () => {
    const { service, library, camera } = setup();
    const plan = await customPlan(
      service,
      4,
      recipe(library, 'Halb', { filmSimulation: 'provia', color: 4 }),
    );
    camera.faults.disconnectAfterWrites = 1;
    await service.execute(plan);
    camera.faults = {};
    camera.plug(true);
    const [pending] = await service.pendingOperations();
    await service.dismiss(pending!.id);
    expect(await service.pendingOperations()).toEqual([]);
  });

  it('refuses to recover on another body', async () => {
    const { service, library, camera, backups, journal } = setup();
    const plan = await customPlan(service, 4, recipe(library, 'Halb', { color: 4 }));
    camera.faults.disconnectAfterWrites = 0;
    await service.execute(plan);
    const [pending] = await journal.pending();
    const other = new CameraService({
      camera: new SimulatedCamera({ map, serialNumber: 'ANDERE00001' }),
      backups,
      journal,
      clock,
      ids,
      hasher: webCryptoHasher,
      fsMap: map,
      options: () => ({ allowUnverifiedFirmware: false }),
    });
    const outcome = await other.recover(pending!.id);
    expect(!outcome.ok && outcome.error.kind).toBe('OTHER_CAMERA');
  });
});

describe('FS1–FS3', () => {
  it('reads the three FS slots from the settings file', async () => {
    const { service } = setup();
    const slots = await service.readFsSlots();
    expect(slots.ok && slots.value.map((slot) => slot.slot)).toEqual(['FS1', 'FS2', 'FS3']);
    expect(slots.ok && slots.value[0]?.settings.filmSimulation).toBe('realaAce');
  });

  it('writes an FS slot through the settings file and verifies it', async () => {
    const { service, library, camera, backups, journal } = setup();
    const target = recipe(library, 'Neu', { filmSimulation: 'acros', sharpness: 1, highlight: 1.5 });
    const plan = await fsPlan(service, 2, target);
    expect(plan.label).toBe('FS3');
    expect(plan.changes.length).toBeGreaterThan(0);

    const outcome = await service.execute(plan);
    expect(outcome.ok).toBe(true);
    expect(backups.backups).toHaveLength(1);
    expect(await journal.pending()).toEqual([]);
    const file = await camera.readSettingsFile();
    const slots = file.ok ? readFsSlots(map, file.value) : [];
    expect(slots[2]?.settings.filmSimulation).toBe('acros');
    expect(slots[2]?.settings.sharpness).toBe(1);
    expect(slots[2]?.settings.highlight).toBe(1.5);
    // The other slots are untouched.
    expect(slots[0]?.settings.filmSimulation).toBe('realaAce');
  });

  it('leaves the recipe name with an FS write', async () => {
    const { service, library } = setup();
    const before = await service.readFsSlots();
    expect(before.ok && before.value.every((slot) => slot.name !== undefined && slot.recipeOn)).toBe(true);
    const target = recipe(library, 'Grüner Tee', { filmSimulation: 'acros' });
    const plan = await fsPlan(service, 1, target);
    expect(plan).toMatchObject({ cameraName: 'Gruener Tee', nameChanges: true, turnsOn: false });
    expect(plan.currentName).toBe(before.ok ? before.value[1]?.name : '');
    expect(await service.execute(plan)).toMatchObject({ ok: true });
    const after = await service.readFsSlots();
    expect(after.ok && after.value[1]?.name).toBe('Gruener Tee');
    // The same recipe once more: nothing left to write.
    const again = await fsPlan(service, 1, target);
    expect(again).toMatchObject({ changes: [], nameChanges: false });
  });

  it('keeps the recipe when the camera drops only its name', async () => {
    const { service, library, camera, journal } = setup();
    camera.faults.dropFsNames = true;
    const outcome = await service.execute(
      await fsPlan(service, 0, recipe(library, 'Ohne Namen', { filmSimulation: 'acros' })),
    );
    expect(outcome).toMatchObject({ ok: true, value: { nameLost: true } });
    expect(await journal.pending()).toEqual([]);
    const slots = await service.readFsSlots();
    expect(slots.ok && slots.value[0]).toMatchObject({ settings: { filmSimulation: 'acros' } });
    expect(slots.ok && slots.value[0]?.name).toBeUndefined();
  });

  it('sets a shifted white balance and the D-Range Priority in an FS slot', async () => {
    const { service, library } = setup();
    const target = recipe(library, 'Mit Verschiebung', {
      whiteBalance: { mode: 'autoWhitePriority', shiftRed: 3, shiftBlue: -3 },
      dynamicRangePriority: 'strong',
    });
    const plan = await fsPlan(service, 0, target);
    expect(plan).toMatchObject({ kept: [], unsupported: [] });
    expect((await service.execute(plan)).ok).toBe(true);
    const slots = await service.readFsSlots();
    expect(slots.ok && slots.value[0]?.settings).toMatchObject({
      whiteBalance: { mode: 'autoWhitePriority', shiftRed: 3, shiftBlue: -3 },
      dynamicRangePriority: 'strong',
    });
  });

  it('puts right what an app before 2027 wrote with a wrong color and a shift in the wrong place', async () => {
    const { service, library, camera } = setup();
    const target = recipe(library, 'Tageslicht', {
      filmSimulation: 'classicChrome',
      whiteBalance: { mode: 'daylight', shiftRed: 2, shiftBlue: -4 },
    });
    expect((await service.execute(await fsPlan(service, 0, target))).ok).toBe(true);
    const file = await camera.readSettingsFile();
    if (!file.ok) throw new Error(file.error.message);
    // Color 0 as 7, the shift where auto keeps it, nothing where daylight does.
    const old = [
      { offset: 34752, value: 7 },
      { offset: 34792, value: 7 },
      { offset: 34798, value: 13 },
      { offset: 34876, value: 9 },
      { offset: 34882, value: 9 },
    ];
    await camera.restoreSettingsFile(applyEdits(file.value, old, map.checksum.offset));

    const plan = await fsPlan(service, 0, target);
    expect(plan.changes.map((change) => change.path).sort()).toEqual([
      'color',
      'whiteBalance.shiftBlue',
      'whiteBalance.shiftRed',
    ]);
    expect((await service.execute(plan)).ok).toBe(true);
    expect((await fsPlan(service, 0, target)).changes).toEqual([]);
  });

  it('restores the backup by itself when the read-back differs', async () => {
    const { service, library, camera, journal } = setup();
    const original = await camera.readSettingsFile();
    const plan = await fsPlan(service, 0, recipe(library, 'Kaputt', { filmSimulation: 'velvia' }));
    camera.faults.corruptRestore = true;
    const outcome = await service.execute(plan);
    expect(!outcome.ok && outcome.error.kind).toBe('ROLLBACK_FAILED');
    // The rollback restore is corrupted as well: the journal keeps the operation for the next connect.
    expect(await journal.pending()).toHaveLength(1);

    camera.faults = {};
    const [pending] = await journal.pending();
    expect((await service.recover(pending!.id)).ok).toBe(true);
    const restored = await camera.readSettingsFile();
    const slots =
      restored.ok && original.ok
        ? [readFsSlots(map, restored.value)[0], readFsSlots(map, original.value)[0]]
        : [];
    expect(slots[0]?.settings).toEqual(slots[1]?.settings);
  });

  it('rolls back a write whose read-back differs once', async () => {
    const { service, library, camera, journal } = setup();
    const plan = await fsPlan(service, 1, recipe(library, 'Einmal kaputt', { filmSimulation: 'velvia' }));
    let restores = 0;
    const restore = camera.restoreSettingsFile.bind(camera);
    camera.restoreSettingsFile = async (file) => {
      camera.faults.corruptRestore = restores++ === 0;
      return restore(file);
    };
    const outcome = await service.execute(plan);
    expect(!outcome.ok && outcome.error.kind).toBe('VERIFY_FAILED_ROLLED_BACK');
    expect(await journal.pending()).toEqual([]);
  });
});

describe('backups', () => {
  it('saves a backup on request and restores it', async () => {
    const { service, library, backups } = setup();
    const made = await service.backupNow('Manuell');
    expect(made.ok && made.value.size).toBe(map.fileSize);
    await service.execute(await fsPlan(service, 0, recipe(library, 'Anders', { filmSimulation: 'velvia' })));
    const listed = await service.listBackups();
    expect(listed).toHaveLength(2);
    const restored = await service.restoreBackup(made.ok ? made.value.id : '');
    expect(restored.ok).toBe(true);
    const slots = await service.readFsSlots();
    expect(slots.ok && slots.value[0]?.settings.filmSimulation).toBe('realaAce');
    expect(backups.backups).toHaveLength(3);
  });

  it('refuses unknown backups', async () => {
    const { service } = setup();
    const outcome = await service.restoreBackup('nope');
    expect(!outcome.ok && outcome.error.kind).toBe('BACKUP_NOT_FOUND');
  });
});

describe('refusals before anything is written', () => {
  async function withStatus(patch: Record<string, unknown>) {
    const context = setup();
    const status = await context.camera.status();
    const base = status.ok ? status.value : undefined;
    context.camera.status = () => Promise.resolve({ ok: true, value: base && { ...base, ...patch } });
    return context;
  }

  it('asks for the right USB mode', async () => {
    const { service, library } = await withStatus({
      usbMode: { raw: 5, label: 'USB-TETHER', allowsSettingsAccess: false },
    });
    const outcome = await service.prepareCustomWrite(1, recipe(library, 'X', {}));
    expect(!outcome.ok && outcome.error.kind).toBe('WRONG_USB_MODE');
    expect(!outcome.ok && outcome.error.detail).toBe('USB-TETHER');
  });

  it('tells the card-reader mode from other wrong modes', () => {
    expect(
      inCardReaderMode({ label: 'nicht USB RAW CONV./BACKUP RESTORE', allowsSettingsAccess: false }),
    ).toBe(true);
    expect(inCardReaderMode({ raw: null, label: '', allowsSettingsAccess: false })).toBe(true);
    expect(inCardReaderMode({ raw: 5, label: 'USB-TETHER', allowsSettingsAccess: false })).toBe(false);
    expect(inCardReaderMode({ raw: 6, label: 'RAW CONV./BACKUP RESTORE', allowsSettingsAccess: true })).toBe(
      false,
    );
  });

  it('names unsupported bodies', async () => {
    const { service } = await withStatus({ model: 'X-T50' });
    const overview = await service.overview();
    expect(overview.ok && overview.value?.customSlots).toEqual({
      ok: false,
      reason: 'Die X-T50 wird noch nicht unterstützt.',
    });
    expect(overview.ok && overview.value?.fsSlots.ok).toBe(false);
    const slots = await service.readCustomSlots();
    expect(!slots.ok && slots.error.kind).toBe('UNSUPPORTED_CAMERA');
  });

  it('needs the slot selector and the file transfer', async () => {
    const noSelector = await withStatus({ advertisesSlotSelector: false });
    expect((await noSelector.service.readCustomSlots()).ok).toBe(false);
    expect((await noSelector.service.backupNow('x')).ok).toBe(false);
    const noTransfer = await withStatus({ advertisesObjectTransfer: false });
    expect((await noTransfer.service.readFsSlots()).ok).toBe(false);
    expect((await noTransfer.service.backupNow('x')).ok).toBe(false);
    const fs = await noTransfer.service.prepareFsWrite(0, recipe(noTransfer.library, 'X', {}));
    expect(!fs.ok && fs.error.kind).toBe('UNSUPPORTED_CAMERA');
  });

  it('refuses unknown FS slots and other cameras', async () => {
    const { service, library } = setup();
    const unknown = await service.prepareFsWrite(5, recipe(library, 'X', {}));
    expect(!unknown.ok && unknown.error.kind).toBe('INVALID_PARAMS');
    const plan = await customPlan(service, 1, recipe(library, 'X', { color: 1 }));
    const outcome = await service.execute({ ...plan, camera: { ...plan.camera, serialHash: 'anders' } });
    expect(!outcome.ok && outcome.error.kind).toBe('OTHER_CAMERA');
  });

  it('passes bridge errors through', async () => {
    const { service, camera, library } = setup();
    camera.status = () =>
      Promise.resolve({ ok: false, error: { kind: 'BRIDGE_UNAVAILABLE', message: 'weg' } });
    for (const outcome of [
      await service.overview(),
      await service.readCustomSlots(),
      await service.readFsSlots(),
      await service.prepareCustomWrite(1, recipe(library, 'X', {})),
    ]) {
      expect(!outcome.ok && outcome.error.kind).toBe('BRIDGE_UNAVAILABLE');
    }
  });

  it('reports a camera that is gone while reading', async () => {
    const { service, camera, library } = setup();
    camera.plug(false);
    for (const outcome of [
      await service.readCustomSlots(),
      await service.prepareFsWrite(0, recipe(library, 'X', {})),
    ]) {
      expect(!outcome.ok && outcome.error.kind).toBe('NO_CAMERA');
    }
  });

  it('rejects a settings file of the wrong shape', async () => {
    const { service, camera } = setup();
    camera.readSettingsFile = () => Promise.resolve({ ok: true, value: new Uint8Array(10) });
    const outcome = await service.readFsSlots();
    expect(!outcome.ok && outcome.error.kind).toBe('INVALID_SETTINGS_FILE');
  });

  it('refuses to restore a backup of another body', async () => {
    const { service, backups } = setup();
    const made = await service.backupNow('x');
    backups.backups[0]!.camera.serialHash = 'anders';
    const outcome = await service.restoreBackup(made.ok ? made.value.id : '');
    expect(!outcome.ok && outcome.error.kind).toBe('OTHER_CAMERA');
  });

  it('recovers only known operations with their backup on a connected camera', async () => {
    const { service, journal, camera } = setup();
    expect((await service.recover('missing')).ok).toBe(false);
    const made = await service.backupNow('x');
    const overview = await service.overview();
    const identity = overview.ok ? overview.value!.identity : undefined;
    await journal.begin({
      id: 'op',
      kind: 'fsSlot',
      target: 'FS1',
      backupId: 'gone',
      startedAt: '',
      camera: identity!,
    });
    expect((await service.recover('op')).ok).toBe(false);
    await journal.finish('op');
    await journal.begin({
      id: 'op2',
      kind: 'fsSlot',
      target: 'FS1',
      backupId: made.ok ? made.value.id : '',
      startedAt: '',
      camera: identity!,
    });
    camera.plug(false);
    const offline = await service.recover('op2');
    expect(!offline.ok && offline.error.kind).toBe('NO_CAMERA');
    camera.plug(true);
    expect((await service.recover('op2')).ok).toBe(true);
  });
});

describe('fault injection', () => {
  const METHODS = ['status', 'readSlots', 'readSettingsFile', 'writeSlot', 'restoreSettingsFile'] as const;

  /** Makes the nth call of one camera method fail with a timeout. */
  function failNth(camera: SimulatedCamera, method: (typeof METHODS)[number], nth: number): void {
    const original = camera[method].bind(camera) as (...args: unknown[]) => Promise<unknown>;
    let calls = 0;
    (camera as unknown as Record<string, unknown>)[method] = (...args: unknown[]) =>
      ++calls === nth
        ? Promise.resolve({ ok: false, error: { kind: 'TIMEOUT', message: 'Zeitüberschreitung' } })
        : original(...args);
  }

  type Context = ReturnType<typeof setup>;
  type Arm = () => void;
  const flows: Record<
    string,
    (context: Context, arm: Arm) => Promise<{ ok: boolean; error?: { message: string } }>
  > = {
    customWrite: async ({ service, library }, arm) => {
      const plan = await customPlan(service, 2, recipe(library, 'F', { filmSimulation: 'velvia', color: 2 }));
      arm();
      return service.execute(plan);
    },
    fsWrite: async ({ service, library }, arm) => {
      const plan = await fsPlan(service, 1, recipe(library, 'F', { filmSimulation: 'velvia', color: 2 }));
      arm();
      return service.execute(plan);
    },
    restore: async ({ service }, arm) => {
      const made = await service.backupNow('x');
      arm();
      return service.restoreBackup(made.ok ? made.value.id : '');
    },
    recover: async ({ service, library, camera }, arm) => {
      const plan = await customPlan(service, 5, recipe(library, 'F', { filmSimulation: 'velvia', color: 2 }));
      camera.faults.disconnectAfterWrites = 1;
      await service.execute(plan);
      camera.faults = {};
      camera.plug(true);
      const [pending] = await service.pendingOperations();
      arm();
      return service.recover(pending?.id ?? '');
    },
  };

  for (const [flow, run] of Object.entries(flows)) {
    for (const method of METHODS) {
      it(`${flow} survives a failing ${method}`, async () => {
        for (let nth = 1; nth <= 5; nth++) {
          const context = setup();
          const outcome = await run(context, () => {
            failNth(context.camera, method, nth);
          });
          expect(typeof outcome.ok).toBe('boolean');
          if (!outcome.ok) expect(outcome.error?.message.length).toBeGreaterThan(0);
        }
      });
    }
  }
});
