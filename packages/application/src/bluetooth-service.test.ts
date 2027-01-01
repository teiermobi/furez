import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  isMonochrome,
  normalizeSettings,
  parseBankMap,
  parseFsMap,
  settingsFileSerial,
  type Recipe,
  type RecipeSettings,
} from '@frs/domain';
import bankJson from '../../domain/maps/bank-map.x-e5.json';
import mapJson from '../../domain/maps/fs-map.x-e5.json';
import { BluetoothService, type BluetoothPlan, type BluetoothStep } from './bluetooth-service';
import { CameraService } from './camera-service';
import { LibraryService } from './library-service';
import {
  MemoryBackupStore,
  MemoryBluetoothTrust,
  MemoryJournal,
  MemoryRecipeStore,
  webCryptoHasher,
} from './memory';
import type { CameraBackup, Compressor } from './ports';
import { SimulatedBluetooth } from './simulated-bluetooth';
import { SimulatedCamera } from './simulator';

const fsMap = parseFsMap(mapJson);
const bankMap = parseBankMap(bankJson);

/** Stands for zlib: two marker bytes, then runs of equal bytes. */
const compressor: Compressor = {
  deflate(bytes) {
    const out: number[] = [0x78, 0x9c];
    for (let at = 0; at < bytes.length;) {
      const value = bytes[at] ?? 0;
      let run = 1;
      while (run < 255 && bytes[at + run] === value) run++;
      out.push(run, value);
      at += run;
    }
    return Promise.resolve(new Uint8Array(out));
  },
  inflate(wire, limit) {
    const out: number[] = [];
    for (let at = 2; at + 1 < wire.length; at += 2)
      for (let left = wire[at] ?? 0; left > 0; left--) out.push(wire[at + 1] ?? 0);
    return out.length > limit ? Promise.reject(new Error('too long')) : Promise.resolve(new Uint8Array(out));
  },
};

let counter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
let minute = 0;
const clock = { now: () => new Date(Date.UTC(2026, 11, 29, 10, minute++)) };

/** A map that is not sure of the dynamic range priority. */
const unsureMap = parseBankMap({
  ...bankJson,
  fields: bankJson.fields.map((field) =>
    field.key === 'dynamicRangePriority' ? { ...field, evidence: 'unverified' } : field,
  ),
});

function setup(options: { firmware?: string; withoutUsb?: boolean; unsure?: boolean } = {}) {
  const { withoutUsb, unsure, ...body } = options;
  const camera = new SimulatedCamera({ map: fsMap, bankMap, ...body });
  const backups = new MemoryBackupStore();
  const usb = new CameraService({
    camera,
    backups,
    journal: new MemoryJournal(),
    clock,
    ids,
    hasher: webCryptoHasher,
    fsMap,
    options: () => ({ allowUnverifiedFirmware: true }),
  });
  const bluetooth = new SimulatedBluetooth(camera, compressor);
  const journal = new MemoryJournal();
  const trust = new MemoryBluetoothTrust();
  const steps: BluetoothStep[] = [];
  const notes: string[] = [];
  const create = () =>
    new BluetoothService({
      bluetooth,
      compressor,
      backups,
      journal,
      trust,
      clock,
      ids,
      fsMap,
      bankMap: unsure ? unsureMap : bankMap,
      step: (step) => steps.push(step),
      ...(withoutUsb ? { withoutUsb: { hasher: webCryptoHasher } } : {}),
      busyPause: 0,
      note: (line) => notes.push(line),
    });
  return { camera, usb, backups, bluetooth, journal, trust, steps, notes, create, service: create() };
}

type Setup = ReturnType<typeof setup>;

const library = new LibraryService({ store: new MemoryRecipeStore(), clock, ids });
const recipe = (name: string, change: Partial<RecipeSettings> = {}): Recipe =>
  library.create({ name, settings: normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), ...change }) });

/** A backup over the cable, then the cable out and a connection over the air. */
async function connected(options: { firmware?: string; unsure?: boolean } = {}): Promise<Setup> {
  const all = setup(options);
  await all.usb.backupNow('Kabel');
  all.camera.plug(false);
  expect(await all.service.connect('sim-0001')).toEqual({ ok: true, value: 'none' });
  return all;
}

/** … and the trial passed. */
async function unlocked(options: { unsure?: boolean } = {}): Promise<Setup> {
  const all = await connected(options);
  expect(await all.service.tryOut()).toEqual({ ok: true, value: 'returned' });
  all.bluetooth.powerCycle();
  await all.service.connect('sim-0001');
  expect(await all.service.confirmTrial()).toEqual({ ok: true, value: 'confirmed' });
  return all;
}

async function planned(all: Setup, label: string, wanted: Recipe): Promise<BluetoothPlan> {
  const plan = await all.service.prepare(label, wanted);
  if (!plan.ok) throw new Error(plan.error.message);
  return plan.value;
}

const kind = (result: { ok: boolean; error?: { kind: string } }) => (result.ok ? 'ok' : result.error?.kind);

describe('a camera with an open menu', () => {
  it('is asked again until the menu is closed, and the connection stays', async () => {
    const all = setup();
    await all.usb.backupNow('Kabel');
    all.camera.plug(false);
    all.bluetooth.faults.menuOpen = 4;
    expect(await all.service.connect('sim-0001')).toEqual({ ok: true, value: 'none' });
    expect(all.bluetooth.calls).toHaveLength(5);
    expect(all.steps).toEqual(['waiting', 'backup']);
  });

  it('holds a restore up in its step and changes nothing meanwhile', async () => {
    const all = await connected();
    all.steps.length = 0;
    const restore = all.bluetooth.restore.bind(all.bluetooth);
    all.bluetooth.restore = (wire) => {
      all.bluetooth.restore = restore;
      all.bluetooth.faults.menuOpen = 2;
      return restore(wire);
    };
    expect(await all.service.tryOut()).toEqual({ ok: true, value: 'returned' });
    expect(all.steps).toEqual(['backup', 'write', 'waiting', 'write', 'verify']);
    expect(await all.journal.pending()).toEqual([]);
  });

  it('is given up at some point, with nothing written', async () => {
    const all = setup();
    await all.usb.backupNow('Kabel');
    all.camera.plug(false);
    all.bluetooth.faults.menuOpen = Infinity;
    expect(kind(await all.service.connect('sim-0001'))).toBe('CAMERA_BUSY');
    expect(all.bluetooth.calls).not.toContain('restore');
  });
});

describe('a call to a camera that is off', () => {
  let silences: boolean[] = [];
  const silence = (silent: boolean): void => void silences.push(silent);
  beforeEach(() => {
    silences = [];
  });

  it('waits until the camera is switched on, and asks it nothing', async () => {
    const all = await unlocked();
    all.bluetooth.switchOff();
    all.bluetooth.calls.length = 0;
    const call = all.service.call('sim-0001', silence);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    expect(silences).toEqual([true]);
    expect((await all.service.overview()).ok && all.bluetooth.calls).toEqual([]);
    all.bluetooth.switchOn();
    expect(await call).toEqual({ ok: true, value: true });
    expect(silences).toEqual([true, false]);
    expect(await all.service.overview()).toMatchObject({
      ok: true,
      value: { state: { camera: { model: 'X-E5' } }, stage: 'confirmed' },
    });
    expect(all.bluetooth.calls).toEqual([]);
    // Whoever wants something then needs no second connection, and the camera is read once for both answers.
    expect(await all.service.connect('sim-0001')).toEqual({ ok: true, value: 'confirmed' });
    expect(kind(await all.service.readSlots())).toBe('ok');
    expect(all.bluetooth.calls).toEqual(['backup']);
    await all.service.readSlots();
    expect(all.bluetooth.calls).toEqual(['backup', 'backup']);
  });

  it('ends when nobody wants it any more, and that does not count as hanging up', async () => {
    const all = await connected();
    await all.service.tryOut();
    all.bluetooth.switchOff();
    const call = all.service.call('sim-0001', silence);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    await all.service.disconnect();
    expect(kind(await call)).toBe('DISCONNECTED');
    // The camera has been off since the trial, whatever the app did in between.
    all.bluetooth.switchOn();
    expect(kind(await all.service.call('sim-0001', silence))).toBe('ok');
    expect(await all.service.connect('sim-0001')).toEqual({ ok: true, value: 'returned' });
    expect(await all.service.confirmTrial()).toEqual({ ok: true, value: 'confirmed' });
  });

  it('gives up where waiting would not help', async () => {
    const all = setup();
    all.camera.plug(false);
    all.bluetooth.faults.power = 'off';
    expect(kind(await all.service.call('sim-0001', silence))).toBe('BLUETOOTH_OFF');
    const old = setup({ firmware: '1.00' });
    old.camera.plug(false);
    expect(kind(await old.service.call('sim-0001', silence))).toBe('UNSUPPORTED_CAMERA');
    expect(await old.service.overview()).toMatchObject({ ok: true, value: { state: { camera: null } } });
  });
});

describe('before anything is written over Bluetooth', () => {
  it('wants a backup over the cable first', async () => {
    const all = setup();
    all.camera.plug(false);
    expect(kind(await all.service.connect('sim-0001'))).toBe('NEEDS_USB_BACKUP');
    const overview = await all.service.overview();
    expect(overview.ok && overview.value.state.camera).toBeNull();
  });

  it('refuses another model or firmware, whatever the settings allow', async () => {
    const all = setup({ firmware: '1.13' });
    await all.usb.backupNow('Kabel');
    all.camera.plug(false);
    const refused = await all.service.connect('sim-0001');
    expect(kind(refused)).toBe('UNSUPPORTED_CAMERA');
    expect(all.bluetooth.calls).toEqual([]);
  });

  it('says so when the cable is in, Bluetooth is off, the pairing is refused or the camera is gone', async () => {
    const all = setup();
    await all.usb.backupNow('Kabel');
    expect(kind(await all.service.connect('sim-0001'))).toBe('CAMERA_BUSY');
    all.camera.plug(false);
    all.bluetooth.faults.refusePairing = true;
    expect(kind(await all.service.connect('sim-0001'))).toBe('PAIRING_FAILED');
    expect(kind(await all.service.connect('other'))).toBe('NO_CAMERA');
    expect((await all.service.scan()).ok).toBe(true);
    all.bluetooth.faults.power = 'off';
    expect(kind(await all.service.scan())).toBe('BLUETOOTH_OFF');
  });

  it('does not take a damaged backup for a whole one', async () => {
    const all = setup();
    await all.usb.backupNow('Kabel');
    all.camera.plug(false);
    all.bluetooth.faults.damageBackup = true;
    expect(kind(await all.service.connect('sim-0001'))).toBe('TRANSFER_FAILED');
  });

  it('takes a whole file that adds up differently, as after pairing a new device, and notes where', async () => {
    const all = await connected();
    const file = all.camera.peekFile();
    file[0xea10] = (file[0xea10] ?? 0) + 1;
    all.camera.replaceFile(file);
    all.notes.length = 0;
    expect(await all.service.tryOut()).toEqual({ ok: true, value: 'returned' });
    const notes = all.notes.join('\n');
    expect(notes).toContain('70524 unpacked, 70524 announced');
    expect(notes).toMatch(/adds up differently, \d+ bytes differ: .*ea10/);
    // Never the number of the body.
    expect(notes).not.toContain('12345678');
  });

  it('does not write recipes before the trial', async () => {
    const all = await connected();
    expect(kind(await all.service.prepare('FS1', recipe('A')))).toBe('NOT_TRIED_YET');
    expect(kind(await all.service.confirmTrial())).toBe('NOT_TRIED_YET');
    expect(all.bluetooth.calls).not.toContain('restore');
  });
});

describe('the trial', () => {
  it('sends the very bytes of the backup back and stores that backup before', async () => {
    const all = await connected();
    const sent: Uint8Array[] = [];
    const restore = all.bluetooth.restore.bind(all.bluetooth);
    all.bluetooth.restore = (wire) => {
      sent.push(wire);
      return restore(wire);
    };
    expect(await all.service.tryOut()).toEqual({ ok: true, value: 'returned' });
    const kept = all.backups.backups.find((backup) => backup.transport === 'bluetooth');
    expect(sent).toHaveLength(1);
    expect(kept?.wire).toEqual(sent[0]);
    expect(kept?.reason).toBe('Vor der Bluetooth-Probe');
    // The byte this body changes by itself was found and is let through from now on.
    expect(all.trust.entries[0]?.live).toEqual([0x6e8]);
    expect(all.steps).toEqual(['backup', 'write', 'verify']);
    expect(await all.journal.pending()).toEqual([]);
  });

  it('is only passed after switching off and on, and is remembered', async () => {
    const all = await connected();
    await all.service.tryOut();
    expect(kind(await all.service.confirmTrial())).toBe('NOT_TRIED_YET');
    expect(kind(await all.service.prepare('FS1', recipe('A')))).toBe('NOT_TRIED_YET');
    // Asking for the connection again while it is still there is not switching off.
    await all.service.connect('sim-0001');
    expect(kind(await all.service.confirmTrial())).toBe('NOT_TRIED_YET');
    all.bluetooth.powerCycle();
    await all.service.connect('sim-0001');
    const overview = await all.service.overview();
    expect(overview.ok && [overview.value.stage, overview.value.reconnected]).toEqual(['returned', true]);
    expect((await all.service.confirmTrial()).ok).toBe(true);
    // A new start of the app knows it still.
    expect(await all.create().connect('sim-0001')).toEqual({ ok: true, value: 'confirmed' });
  });

  it('does not take a new start of the app or its own disconnecting for switching the camera off', async () => {
    const all = await connected();
    await all.service.tryOut();
    await all.service.disconnect();
    await all.service.connect('sim-0001');
    expect(kind(await all.service.confirmTrial())).toBe('NOT_TRIED_YET');

    const next = all.create();
    all.bluetooth.powerCycle();
    expect(await next.connect('sim-0001')).toEqual({ ok: true, value: 'returned' });
    const overview = await next.overview();
    expect(overview.ok && overview.value.reconnected).toBe(false);
    expect(kind(await next.confirmTrial())).toBe('NOT_TRIED_YET');
    all.bluetooth.powerCycle();
    await next.connect('sim-0001');
    expect(await next.confirmTrial()).toEqual({ ok: true, value: 'confirmed' });
  });

  it('does one thing at a time and keeps what is under way to itself', async () => {
    const all = await connected();
    const trial = all.service.tryOut();
    expect(kind(await all.service.tryOut())).toBe('OPERATION_PENDING');
    const during = await all.service.overview();
    expect(during.ok && [during.value.busy, during.value.pending]).toEqual([true, undefined]);
    expect((await trial).ok).toBe(true);
    const after = await all.service.overview();
    expect(after.ok && after.value.busy).toBe(false);
  });

  it('stays locked when a recipe changed while the camera was off', async () => {
    const all = await connected();
    await all.service.tryOut();
    all.bluetooth.powerCycle();
    all.camera.touchFile([{ offset: 1991, value: 4 }]);
    await all.service.connect('sim-0001');
    expect(kind(await all.service.confirmTrial())).toBe('TRANSFER_FAILED');
    expect(all.trust.entries[0]?.stage).toBe('returned');
  });

  it('leaves the way back open when other values come back', async () => {
    const all = await connected();
    all.bluetooth.faults.corruptRestores = 1;
    expect(kind(await all.service.tryOut())).toBe('ROLLBACK_FAILED');
    const overview = await all.service.overview();
    const pending = overview.ok ? overview.value.pending : undefined;
    expect(pending?.target).toBe('Bluetooth-Probe');
    expect(kind(await all.service.tryOut())).toBe('OPERATION_PENDING');
    expect((await all.service.recover(pending!.id)).ok).toBe(true);
    expect(await all.journal.pending()).toEqual([]);
  });

  it('learns nothing from a trial that broke off, and breaks nothing', async () => {
    const all = await connected();
    all.bluetooth.faults.cutRestore = true;
    expect(kind(await all.service.tryOut())).toBe('DISCONNECTED');
    expect(all.trust.entries).toEqual([]);
    expect(await all.journal.pending()).toEqual([]);
  });
});

describe('recipes over Bluetooth', () => {
  const bright = { filmSimulation: 'velvia', color: 3, highlight: 1.5 } as const;

  it('writes FS1 with its name, checks it and leaves everything else alone', async () => {
    const all = await unlocked();
    const before = await all.service.readSlots();
    all.steps.length = 0;
    const plan = await planned(all, 'FS1', recipe('Marktplatz', bright));
    expect(plan.changes.map((change) => change.path)).toContain('filmSimulation');
    const done = await all.service.execute(plan);
    expect(done.ok && done.value.label).toBe('FS1');
    expect(all.steps).toEqual(['backup', 'write', 'verify']);
    const after = await all.service.readSlots();
    expect(after.ok && after.value.fs[0]).toMatchObject({ name: 'Marktplatz', settings: bright });
    expect(after.ok && after.value.fs.slice(1)).toEqual(before.ok && before.value.fs.slice(1));
    expect(after.ok && after.value.custom).toEqual(before.ok && before.value.custom);
    expect(all.backups.backups.at(-1)?.reason).toBe('Vor dem Schreiben von FS1 über Bluetooth');
  });

  it('writes a C slot, and the cable sees the same', async () => {
    const all = await unlocked();
    const slots = await all.service.readSlots();
    const at = slots.ok
      ? slots.value.custom.findIndex((slot) => !isMonochrome(slot.settings.filmSimulation))
      : 0;
    const current = slots.ok ? slots.value.custom[at] : undefined;
    expect(current?.uncertain).toEqual([]);
    const wanted: Recipe = {
      ...recipe('Abendrunde'),
      settings: normalizeSettings({ ...current!.settings, filmSimulation: 'astia', noiseReduction: -3 }),
    };
    const plan = await planned(all, `C${at + 1}`, wanted);
    expect((await all.service.execute(plan)).ok).toBe(true);
    all.camera.plug(true);
    const usb = await all.usb.readCustomSlots();
    expect(usb.ok && usb.value[at]).toMatchObject({ name: 'Abendrunde', settings: wanted.settings });
  });

  it('does not write a C slot whose values it cannot place, and names them', async () => {
    const all = await unlocked({ unsure: true });
    const refused = await all.service.prepare('C1', recipe('Nacht', { dynamicRangePriority: 'strong' }));
    expect(kind(refused)).toBe('UNPROVEN_FIELDS');
    expect(refused.ok ? '' : refused.error.message).toContain('C1');
    expect(kind(await all.service.prepare('C9', recipe('A')))).toBe('INVALID_PARAMS');
  });

  it('notices a slot changed on the camera since the preview', async () => {
    const all = await unlocked();
    const plan = await planned(all, 'FS2', recipe('A', bright));
    all.camera.touchFile([{ offset: 1991 + 3, value: 9 }]);
    const count = all.bluetooth.calls.filter((call) => call === 'restore').length;
    expect(kind(await all.service.execute(plan))).toBe('STALE_PLAN');
    expect(all.bluetooth.calls.filter((call) => call === 'restore')).toHaveLength(count);
  });

  it('puts the old state back when the camera shows something else', async () => {
    const all = await unlocked();
    const before = await all.service.readSlots();
    const plan = await planned(all, 'FS1', recipe('A', bright));
    all.bluetooth.faults.corruptRestores = 1;
    expect(kind(await all.service.execute(plan))).toBe('VERIFY_FAILED_ROLLED_BACK');
    expect(await all.service.readSlots()).toEqual(before);
    expect(await all.journal.pending()).toEqual([]);
  });

  it('keeps the operation open when even that fails, and recovers later', async () => {
    const all = await unlocked();
    const before = await all.service.readSlots();
    const plan = await planned(all, 'FS1', recipe('A', bright));
    all.bluetooth.faults.corruptRestores = 2;
    expect(kind(await all.service.execute(plan))).toBe('ROLLBACK_FAILED');
    const [pending] = await all.journal.pending();
    expect(kind(await all.service.prepare('FS1', recipe('B')))).toBe('OPERATION_PENDING');
    expect((await all.service.recover(pending!.id)).ok).toBe(true);
    expect(await all.service.readSlots()).toEqual(before);
  });

  it('finds the camera again when the link drops after the write', async () => {
    const all = await unlocked();
    const plan = await planned(all, 'FS3', recipe('A', bright));
    all.bluetooth.faults.dropAfterRestore = true;
    expect((await all.service.execute(plan)).ok).toBe(true);
  });

  it('claims nothing when the camera is gone after the write, and leads back later', async () => {
    const all = await unlocked();
    const before = await all.service.readSlots();
    const plan = await planned(all, 'FS1', recipe('A', bright));
    all.bluetooth.faults.offAfterRestore = true;
    const done = await all.service.execute(plan);
    expect(kind(done)).toBe('UNVERIFIED');
    expect(!done.ok && done.error.message).toContain('ließ sich nicht prüfen');
    const [pending] = await all.journal.pending();
    expect(kind(await all.service.connect('sim-0001'))).toBe('NO_CAMERA');
    all.bluetooth.powerCycle();
    expect((await all.service.connect('sim-0001')).ok).toBe(true);
    expect(kind(await all.service.prepare('FS1', recipe('B')))).toBe('OPERATION_PENDING');
    expect((await all.service.recover(pending!.id)).ok).toBe(true);
    expect(await all.service.readSlots()).toEqual(before);
  });

  it('says that nothing changed when the write broke off', async () => {
    const all = await unlocked();
    const plan = await planned(all, 'FS3', recipe('A', bright));
    all.bluetooth.faults.cutRestore = true;
    const broken = await all.service.execute(plan);
    expect(kind(broken)).toBe('TRANSFER_FAILED');
    expect(await all.journal.pending()).toEqual([]);
  });

  it('writes nothing when the backup cannot be stored whole', async () => {
    const all = await unlocked();
    const plan = await planned(all, 'FS1', recipe('A', bright));
    const save = all.backups.save.bind(all.backups);
    all.backups.save = (backup: CameraBackup) =>
      save({ ...backup, settingsFile: backup.settingsFile.slice(1) });
    expect(kind(await all.service.execute(plan))).toBe('BACKUP_FAILED');
    all.backups.save = () => Promise.reject(new Error('disk full'));
    expect(kind(await all.service.execute(plan))).toBe('BACKUP_FAILED');
    expect(all.bluetooth.calls.filter((call) => call === 'restore')).toHaveLength(1);
  });

  it('keeps Bluetooth backups away from the cable, and lets a person keep the state as it is', async () => {
    const all = await unlocked();
    all.camera.plug(true);
    const backup = (await all.usb.listBackups()).find((entry) => entry.transport === 'bluetooth');
    expect(kind(await all.usb.restoreBackup(backup!.id))).toBe('INVALID_PARAMS');
    await all.journal.begin({
      id: 'x',
      kind: 'bluetooth',
      target: 'FS1',
      backupId: 'gone',
      startedAt: '',
      camera: backup!.camera,
    });
    expect(kind(await all.service.recover('x'))).toBe('BACKUP_NOT_FOUND');
    await all.service.dismiss('x');
    expect(await all.journal.pending()).toEqual([]);
    await all.service.disconnect();
    const overview = await all.service.overview();
    expect(overview.ok && overview.value.stage).toBeUndefined();
  });
});

describe('putting a stored backup back', () => {
  const bright = { filmSimulation: 'velvia', color: 3 } as const;

  it('stores the state before, restores the bytes of then and checks them', async () => {
    const all = await unlocked();
    const before = await all.service.readSlots();
    const kept = await all.service.backupNow();
    if (!kept.ok) throw new Error(kept.error.message);
    expect(kept.value.reason).toBe('Von Hand über Bluetooth');
    await all.service.execute(await planned(all, 'FS1', recipe('Marktplatz', bright)));
    expect(await all.service.readSlots()).not.toEqual(before);
    all.steps.length = 0;
    expect((await all.service.restoreBackup(kept.value.id)).ok).toBe(true);
    expect(all.steps).toEqual(['backup', 'write', 'verify']);
    expect(await all.service.readSlots()).toEqual(before);
    expect(all.backups.backups.at(-1)?.reason).toBe('Vor dem Zurückspielen über Bluetooth');
    expect(await all.journal.pending()).toEqual([]);
  });

  it('goes back to the state before when the camera shows something else', async () => {
    const all = await unlocked();
    const kept = await all.service.backupNow();
    await all.service.execute(await planned(all, 'FS1', recipe('Marktplatz', bright)));
    const before = await all.service.readSlots();
    all.bluetooth.faults.corruptRestores = 1;
    expect(kind(await all.service.restoreBackup(kept.ok ? kept.value.id : ''))).toBe(
      'VERIFY_FAILED_ROLLED_BACK',
    );
    expect(await all.service.readSlots()).toEqual(before);
  });

  it('refuses before the trial, without a Bluetooth backup, for another body and for another firmware', async () => {
    const fresh = await connected();
    expect(kind(await fresh.service.restoreBackup('x'))).toBe('NOT_TRIED_YET');
    const all = await unlocked();
    const [usb] = all.backups.backups;
    expect(kind(await all.service.restoreBackup(usb!.id))).toBe('BACKUP_NOT_FOUND');
    const kept = all.backups.backups.find((backup) => backup.wire)!;
    await all.backups.save({ ...kept, id: 'other', camera: { ...kept.camera, serialHash: 'other' } });
    expect(kind(await all.service.restoreBackup('other'))).toBe('OTHER_CAMERA');
    await all.backups.save({ ...kept, id: 'old', camera: { ...kept.camera, firmware: '1.10' } });
    expect(kind(await all.service.restoreBackup('old'))).toBe('UNVERIFIED_FIRMWARE');
    expect(all.bluetooth.calls.filter((call) => call === 'restore')).toHaveLength(1);
  });
});

describe('on a device without a cable', () => {
  /** Never had a cable in, and the trial passed. */
  async function cordless(): Promise<Setup> {
    const all = setup({ withoutUsb: true });
    all.camera.plug(false);
    expect(await all.service.connect('sim-0001')).toEqual({ ok: true, value: 'none' });
    expect(await all.service.tryOut()).toEqual({ ok: true, value: 'returned' });
    all.bluetooth.powerCycle();
    await all.service.connect('sim-0001');
    expect(await all.service.confirmTrial()).toEqual({ ok: true, value: 'confirmed' });
    return all;
  }

  it('knows the body from its own file, and stores no serial number next to it', async () => {
    const all = await cordless();
    const [kept] = all.backups.backups;
    const serial = settingsFileSerial(kept!.settingsFile);
    expect(kept?.camera).toEqual({
      model: 'X-E5',
      firmware: '1.12',
      serialMasked: `…${serial.slice(-4)}`,
      serialHash: await webCryptoHasher.sha256(serial),
    });
    expect(JSON.stringify([all.trust.entries, kept?.camera])).not.toContain(serial);
  });

  it('still wants the whole trial before the first recipe', async () => {
    const all = setup({ withoutUsb: true });
    all.camera.plug(false);
    await all.service.connect('sim-0001');
    expect(kind(await all.service.prepare('FS1', recipe('A')))).toBe('NOT_TRIED_YET');
    await all.service.tryOut();
    expect(kind(await all.service.prepare('FS1', recipe('A')))).toBe('NOT_TRIED_YET');
    expect(kind(await all.service.confirmTrial())).toBe('NOT_TRIED_YET');
    expect(all.bluetooth.calls.filter((call) => call === 'restore')).toHaveLength(1);
  });

  it('writes FS1 to FS3 and C1 to C7', async () => {
    const all = await cordless();
    const plan = await planned(all, 'FS2', recipe('Marktplatz', { filmSimulation: 'velvia' }));
    expect((await all.service.execute(plan)).ok).toBe(true);
    const before = await all.service.readSlots();
    expect(before.ok && before.value.custom.map((slot) => [slot.label, slot.uncertain, slot.issues])).toEqual(
      ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'].map((label) => [label, [], []]),
    );
    expect(before.ok && before.value.fs[1]).toMatchObject({ name: 'Marktplatz' });
    const wanted = recipe('Nachtzug', {
      filmSimulation: 'acrosR',
      monochromaticColor: { warmCool: 3, magentaGreen: -2 },
      whiteBalance: { mode: 'autoWhitePriority', kelvin: 5600, shiftRed: 2, shiftBlue: -4 },
      dynamicRangePriority: 'strong',
      grain: { strength: 'strong', size: 'large' },
      clarity: -2,
    });
    const nightly = await planned(all, 'C4', wanted);
    expect(nightly.empty).toBe(false);
    expect((await all.service.execute(nightly)).ok).toBe(true);
    const after = await all.service.readSlots();
    expect(after.ok && after.value.custom[3]).toMatchObject({ name: 'Nachtzug', settings: wanted.settings });
    expect(after.ok && after.value.custom.filter((slot) => slot.label !== 'C4')).toEqual(
      before.ok && before.value.custom.filter((slot) => slot.label !== 'C4'),
    );
    expect(after.ok && after.value.fs).toEqual(before.ok && before.value.fs);
  });

  it('puts an empty C slot in use, and notices when the camera did so since the preview', async () => {
    const all = await cordless();
    const empty = { offset: bankMap.filled + 5, value: 0 };
    all.camera.touchFile([empty]);
    const before = await all.service.readSlots();
    expect(before.ok && before.value.custom.map((slot) => slot.empty)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      false,
    ]);
    const plan = await planned(all, 'C6', recipe('Marktplatz', { filmSimulation: 'velvia' }));
    expect(plan.empty).toBe(true);
    all.camera.touchFile([{ ...empty, value: 1 }]);
    expect(kind(await all.service.execute(plan))).toBe('STALE_PLAN');
    all.camera.touchFile([empty]);
    expect((await all.service.execute(plan)).ok).toBe(true);
    const after = await all.service.readSlots();
    expect(after.ok && after.value.custom[5]).toMatchObject({
      name: 'Marktplatz',
      empty: false,
      settings: { filmSimulation: 'velvia' },
    });
  });

  it('holds every later file against the first one stored, and notes where they differ', async () => {
    const all = await cordless();
    const file = all.camera.peekFile();
    file[0x5000] = 1;
    all.camera.replaceFile(file);
    all.notes.length = 0;
    expect((await all.service.readSlots()).ok).toBe(true);
    expect(all.notes.join('\n')).toMatch(
      /newest one over Bluetooth: checksum adds up differently, \d+ bytes differ: .*5000/,
    );
  });

  it('is no dead end: from the first connection to a recipe on the camera without any cable', async () => {
    const all = await cordless();
    expect(all.backups.backups.every((backup) => backup.transport === 'bluetooth')).toBe(true);
    const plan = await planned(all, 'FS1', recipe('Marktplatz'));
    expect((await all.service.execute(plan)).ok).toBe(true);
  });

  it('writes nothing when two files in a row do not fit together', async () => {
    const all = setup({ withoutUsb: true });
    all.camera.plug(false);
    await all.service.connect('sim-0001');
    const backup = all.bluetooth.backup.bind(all.bluetooth);
    let reads = 0;
    all.bluetooth.backup = () => {
      if (++reads === 2) {
        const file = all.camera.peekFile();
        file.fill(1, 0x5000, 0x5040);
        all.camera.replaceFile(file);
      }
      return backup();
    };
    expect(kind(await all.service.tryOut())).toBe('TRANSFER_FAILED');
    expect(all.bluetooth.calls).not.toContain('restore');
  });

  it('does not take a file without a serial number', async () => {
    const all = setup({ withoutUsb: true });
    all.camera.plug(false);
    const file = all.camera.peekFile();
    file.fill(0, 0x34, 0x54);
    all.camera.replaceFile(file);
    expect(kind(await all.service.connect('sim-0001'))).toBe('NEEDS_USB_BACKUP');
  });
});
