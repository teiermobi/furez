import {
  BluetoothService,
  LibraryService,
  MemoryRecipeStore,
  SimulatedBluetooth,
  SimulatedCamera,
  UpdateService,
  webCryptoHasher,
  type BluetoothPort,
  type UpdateProgress,
} from '@frs/application';
import { DEFAULT_SETTINGS, madeUpInterface, parseBankMap, parseFsMap } from '@frs/domain';
import bankMapFile from '@frs/domain/maps/bank-map.x-e5.json';
import fsMapFile from '@frs/domain/maps/fs-map.x-e5.json';
import { describe, expect, it, vi } from 'vitest';
import type { CameraLink, LinkAnswer } from '../../modules/camera-link';
import { fromBase64, toBase64 } from '../core/base64';
import { MemoryFolder } from '../core/folder';
import { REASON_CODES } from '../core/reasons';
import { FolderBackupStore, FolderJournal, FolderTrust } from '../core/stores';
import { zlib } from '../core/zlib';
import { nativeBluetooth } from './native-bluetooth';
import { direct, heard } from './reach';

/*
 * The phone's own parts together: its storage, its zlib, its way over the native bridge, and the service of the Mac
 * app in between. Only the radio is simulated.
 */

const clock = { now: () => new Date(Date.UTC(2026, 11, 29, 10, 0, counter)) };
let counter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
const [fsMap, bankMap] = [parseFsMap(fsMapFile), parseBankMap(bankMapFile)];

/** What CameraLinkModule.swift answers, with the simulated camera behind it. */
function linkTo(port: BluetoothPort): CameraLink {
  const answer = async <T, U>(
    work:
      | ReturnType<BluetoothPort['restore']>
      | Promise<{ ok: true; value: T } | { ok: false; error: { kind: string; message: string } }>,
    map: (value: T) => U,
  ): Promise<LinkAnswer<U>> => {
    const result = await work;
    return result.ok ? { ok: true, value: map(result.value as T) } : { ok: false, ...result.error };
  };
  const listeners = new Map<object, string>();
  const tell = (name: string, event: object): void => {
    for (const [listener, wanted] of listeners) {
      if (wanted === name) (listener as (event: object) => void)(event);
    }
  };
  return {
    addListener: (event: string, listener: object) => {
      listeners.set(listener, event);
      return { remove: () => listeners.delete(listener) };
    },
    state: async () => {
      const state = await port.state();
      if (!state.ok) throw new Error('state');
      const { power, camera, known } = state.value;
      return { power, ...(camera ? { camera } : {}), ...(known ? { known } : {}) };
    },
    scan: () => answer(port.scan(), (found) => found),
    connect: (id) => answer(port.connect(id), (camera) => camera),
    call: (id) =>
      answer(
        port.call?.(id, (silent) => {
          tell('silence', { silent });
        }) ?? port.connect(id),
        (camera) => camera,
      ),
    permission: () => 'allowed',
    away: () => Promise.resolve(false),
    disconnect: () => port.disconnect(),
    sentAway: () => undefined,
    backup: () => answer(port.backup(), ({ size, wire }) => ({ size, wire: toBase64(wire) })),
    restore: (wire) => answer(port.restore(fromBase64(wire)), () => true as const),
    offer: (wire, fast) =>
      answer(
        port.offer(
          fromBase64(wire),
          (share) => {
            tell('offered', { sent: Math.round(share * 1000), total: 1000 });
          },
          fast,
        ),
        // The camera refuses every part as settings.
        () => false,
      ),
    notes: () => [],
    note: () => undefined,
    copy: () => undefined,
    privateFolder: () => '',
  };
}

function phone(interfaceVersion?: string) {
  const camera = new SimulatedCamera({
    map: fsMap,
    bankMap,
    ...(interfaceVersion === undefined ? {} : { interfaceVersion }),
  });
  camera.plug(false);
  const radio = new SimulatedBluetooth(camera, zlib);
  const folder = new MemoryFolder();
  const service = new BluetoothService({
    bluetooth: nativeBluetooth(linkTo(radio)),
    compressor: zlib,
    backups: new FolderBackupStore(folder),
    journal: new FolderJournal(folder),
    trust: new FolderTrust(folder),
    clock,
    ids,
    fsMap,
    bankMap,
    step: () => undefined,
    withoutUsb: { hasher: webCryptoHasher },
    reasons: REASON_CODES,
  });
  const connect = async () => {
    const found = await service.scan();
    return service.connect(found.ok ? (found.value[0]?.id ?? '') : '');
  };
  return { camera, radio, folder, service, connect };
}

const library = new LibraryService({ store: new MemoryRecipeStore(), clock, ids });
const recipe = library.create({
  name: 'Grüner Hafen',
  settings: {
    ...structuredClone(DEFAULT_SETTINGS),
    filmSimulation: 'classicNeg',
    highlight: -1,
    shadow: 1.5,
  },
});

async function trusted() {
  const all = phone();
  await all.connect();
  await all.service.tryOut();
  all.radio.powerCycle();
  await all.connect();
  await all.service.confirmTrial();
  return all;
}

describe('the phone and the camera', () => {
  it('writes nothing before the trial has held through a restart', async () => {
    const { service, connect, radio, camera } = phone();
    const before = camera.peekFile();
    expect(await connect()).toEqual({ ok: true, value: 'none' });
    expect(await service.prepare('FS1', recipe)).toMatchObject({
      ok: false,
      error: { kind: 'NOT_TRIED_YET' },
    });
    expect(await service.tryOut()).toEqual({ ok: true, value: 'returned' });
    expect(await service.prepare('FS1', recipe)).toMatchObject({
      ok: false,
      error: { kind: 'NOT_TRIED_YET' },
    });
    // Without a restart there is nothing to compare yet.
    expect(await service.confirmTrial()).toMatchObject({ ok: false, error: { kind: 'NOT_TRIED_YET' } });
    radio.powerCycle();
    expect(await connect()).toEqual({ ok: true, value: 'returned' });
    expect(await service.confirmTrial()).toEqual({ ok: true, value: 'confirmed' });
    // Its own counters move; nothing else did.
    const after = camera.peekFile();
    expect([...after].filter((byte, at) => byte !== before[at]).length).toBeLessThan(16);
  });

  it('puts a recipe on C3, which was empty until then', async () => {
    const { service, camera } = await trusted();
    camera.touchFile([{ offset: bankMap.filled + 2, value: 0 }]);
    const plan = await service.prepare('C3', recipe);
    if (!plan.ok) throw new Error(plan.error.message);
    expect(plan.value.empty).toBe(true);
    expect(await service.execute(plan.value)).toMatchObject({ ok: true, value: { label: 'C3' } });
    const slots = await service.readSlots();
    expect(slots.ok && slots.value.custom).toHaveLength(7);
    expect(slots.ok && slots.value.custom[2]).toMatchObject({
      empty: false,
      name: 'Gruener Hafen',
      settings: { filmSimulation: 'classicNeg', highlight: -1, shadow: 1.5 },
    });
  });

  it('puts a recipe on FS2, backs up first and can put everything back', async () => {
    const { service, folder } = await trusted();
    const files = folder.files.size;
    const plan = await service.prepare('FS2', recipe);
    if (!plan.ok) throw new Error(plan.error.message);
    expect(await service.execute(plan.value)).toMatchObject({ ok: true, value: { label: 'FS2' } });
    // Three files for the backup made before.
    expect(folder.files.size).toBe(files + 3);
    const slots = await service.readSlots();
    expect(slots.ok && slots.value.fs[1]).toMatchObject({
      recipeOn: true,
      name: 'Gruener Hafen',
      settings: { filmSimulation: 'classicNeg', highlight: -1, shadow: 1.5 },
    });
    const [newest] = await new FolderBackupStore(folder).list();
    expect(newest?.reason).toBe('write:FS2');
    expect(await service.restoreBackup(newest?.id ?? '')).toMatchObject({ ok: true });
    const back = await service.readSlots();
    expect(back.ok && back.value.fs[1]?.settings.filmSimulation).not.toBe('classicNeg');
  });

  it('remembers an interrupted transfer after the app was closed, and puts the backup back', async () => {
    const { service, radio, folder, connect } = await trusted();
    const plan = await service.prepare('FS1', recipe);
    if (!plan.ok) throw new Error(plan.error.message);
    radio.faults.offAfterRestore = true;
    expect(await service.execute(plan.value)).toMatchObject({ ok: false, error: { kind: 'UNVERIFIED' } });
    const [pending] = await new FolderJournal(folder).pending();
    expect(pending?.target).toBe('FS1');
    radio.powerCycle();
    await connect();
    expect(await service.recover(pending?.id ?? '')).toMatchObject({ ok: true });
    expect(await new FolderJournal(folder).pending()).toEqual([]);
  });

  it('never puts the serial number where it could be read', async () => {
    const { folder } = await trusted();
    const written = [...folder.files.values()].filter((file) => typeof file === 'string').join('\n');
    // Over Bluetooth the last character of the number is missing.
    expect(written).toContain('…5XE5');
    expect(written).not.toContain('5AB12345XE5');
  });

  it('has a stand-in where Bluetooth does not work yet', async () => {
    const none = nativeBluetooth(null);
    expect(await none.state()).toEqual({ ok: true, value: { power: 'unsupported', camera: null } });
    for (const call of [none.scan(), none.connect('x'), none.backup(), none.restore(new Uint8Array())])
      expect((await call).ok).toBe(false);
  });
});

describe('the way to a camera this phone knows', () => {
  it('goes straight there, without a search', async () => {
    const { service } = phone();
    expect(await direct(service, 'sim-0001')).toEqual({ ok: true, value: 'none' });
  });

  it('waits for it without a limit, and hears over the bridge that it is silent', async () => {
    const { service, radio } = phone();
    radio.know();
    radio.switchOff();
    const silence: boolean[] = [];
    const call = service.call('sim-0001', (silent) => silence.push(silent));
    await vi.waitFor(() => {
      expect(silence).toEqual([true]);
    });
    radio.switchOn();
    expect(await call).toEqual({ ok: true, value: true });
    expect(silence).toEqual([true, false]);
    // Nothing was read for that.
    expect(radio.calls).toEqual([]);
  });

  it('says when it is away, so that a search follows, and does not find the same silent one again', async () => {
    const { service, radio } = phone();
    expect(await direct(service, 'another phone')).toEqual({ ok: true, value: 'away' });
    const found = await radio.scan();
    expect(found.ok && heard(found.value, 'sim-0001')).toHaveLength(1);
    expect(heard([{ id: 'sim-0001', model: 'X-E5', signal: 0 }], 'sim-0001')).toEqual([]);
    expect(heard([{ id: 'sim-0001', model: 'X-E5', signal: 0 }], undefined)).toHaveLength(1);
  });

  it('tells the person when the camera turned the phone away', async () => {
    const { service, radio } = phone();
    radio.faults.refusePairing = true;
    expect(await direct(service, 'sim-0001')).toMatchObject({ ok: false, error: { kind: 'PAIRING_FAILED' } });
  });
});

describe('a new FUREZ for the camera', () => {
  const next = madeUpInterface({ version: '1.2.1', name: 'FUREZ', program: 24_000, piece: 66_000 });

  async function updating(version?: string) {
    const all = phone(version);
    await all.connect();
    const progress: UpdateProgress[] = [];
    const update = new UpdateService({
      through: (work) => all.service.forUpdate(work),
      progress: (now) => progress.push(now),
    });
    return { ...all, update, progress };
  }

  it('goes over the native bridge in parts and waits for MENU/OK', async () => {
    const { camera, radio, folder, connect, update, progress } = await updating('1.2.0');
    expect(await update.send(next)).toMatchObject({
      ok: true,
      value: { version: '1.2.0', state: 'offered' },
    });
    expect(progress[0]).toEqual({ sent: 0, total: next.length });
    expect(progress.at(-1)).toEqual({ sent: next.length, total: next.length });
    // Between two parts the line moves as well.
    expect(new Set(progress.map(({ sent }) => sent)).size).toBeGreaterThan(20);
    expect(camera.receiver?.state).toBe('offered');

    camera.receiver?.press();
    expect(await update.look()).toMatchObject({ ok: true, value: { state: 'written' } });
    radio.powerCycle();
    await connect();
    expect(await update.look()).toEqual({ ok: true, value: undefined });
    expect(await update.ask()).toMatchObject({ ok: true, value: { version: '1.2.1', state: 'none' } });

    const backups = await new FolderBackupStore(folder).list();
    expect(backups.map(({ reason }) => reason)).toEqual(['update']);
    // What is kept is the camera as it was, without a word about the update.
    const kept = await new FolderBackupStore(folder).load(backups[0]?.id ?? '');
    expect(kept?.settingsFile.slice(6064, 6068)).not.toEqual(new TextEncoder().encode('FZA1'));
  });

  it('says that a camera with an older FUREZ needs the card', async () => {
    const { update } = await updating();
    expect(await update.ask()).toMatchObject({ ok: false, error: { kind: 'NO_RECEIVER' } });
  });
});
