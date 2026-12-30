import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BluetoothService,
  CameraService,
  checkPackage,
  InterfaceReleases,
  MemoryBackupStore,
  MemoryBluetoothTrust,
  MemoryJournal,
  SimulatedBluetooth,
  SimulatedCamera,
  webCryptoHasher,
  type Compressor,
  type UpdateProgress,
} from '@frs/application';
import { madeUpInterface, parseBankMap, parseFsMap } from '@frs/domain';
import bankJson from '../../../../../packages/domain/maps/bank-map.x-e5.json';
import mapJson from '../../../../../packages/domain/maps/fs-map.x-e5.json';
import { InterfaceCards } from './cards';
import { FolderDisks } from './disks';
import { inflateRaw } from './format';
import { InterfacePackages, manifestOf } from './packages';
import { InterfaceService, type InterfaceMemory } from './service';
import { archiveFetch } from './sim-releases';
import { packageFiles, releaseArchive } from './testing';
import { CameraUpdate } from './update';

const fsMap = parseFsMap(mapJson);
const bankMap = parseBankMap(bankJson);

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(await realpath(tmpdir()), 'furez-update-'));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

const compressor: Compressor = {
  deflate: (bytes) => Promise.resolve(Uint8Array.from([0x78, 0x9c, ...bytes])),
  inflate: (wire) => Promise.resolve(wire.slice(2)),
};

const filesOf = (version: string) =>
  packageFiles(version).set('FUREZ.BIN', madeUpInterface({ version, name: 'FUREZ' }));

/** The app with `version` in it and a simulated camera that runs `runs`. */
async function setup({
  version = '1.2.1',
  runs = '1.2.0',
  latency = 0,
}: { version?: string; runs?: string | null; latency?: number } = {}) {
  const found = checkPackage(filesOf(version), version);
  const bundled = path.join(folder, 'bundled', version);
  await mkdir(bundled, { recursive: true });
  for (const [name, bytes] of Object.entries(found.files)) await writeFile(path.join(bundled, name), bytes);
  await writeFile(path.join(bundled, 'paket.json'), JSON.stringify(manifestOf(found)));

  const simulator = new SimulatedCamera({
    map: fsMap,
    bankMap,
    latency,
    ...(runs === null ? {} : { interfaceVersion: runs }),
  });
  let count = 0;
  const shared = {
    backups: new MemoryBackupStore(),
    journal: new MemoryJournal(),
    clock: { now: () => new Date('2026-12-30T10:00:00.000Z') },
    ids: { uuid: () => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}` },
    fsMap,
  };
  const camera = new CameraService({
    camera: simulator,
    ...shared,
    hasher: webCryptoHasher,
    options: () => ({ allowUnverifiedFirmware: false }),
  });
  const bluetooth = new BluetoothService({
    ...shared,
    bluetooth: new SimulatedBluetooth(simulator, compressor),
    compressor,
    trust: new MemoryBluetoothTrust(),
    bankMap,
    step: () => undefined,
    withoutUsb: { hasher: webCryptoHasher },
    busyPause: 0,
  });
  const packages = new InterfacePackages(
    path.join(folder, 'bundled'),
    path.join(folder, 'loaded'),
    () => undefined,
  );
  let remembered: InterfaceMemory = {};
  const service = new InterfaceService({
    packages,
    cards: new InterfaceCards(path.join(folder, 'Volumes'), new FolderDisks()),
    releases: new InterfaceReleases(archiveFetch(undefined), inflateRaw),
    memory: {
      get: () => Promise.resolve(remembered),
      set: (next) => {
        remembered = next;
        return Promise.resolve(next);
      },
    },
    now: () => new Date('2026-12-30T10:00:00.000Z'),
    step: () => undefined,
    log: () => undefined,
  });
  const progress: UpdateProgress[] = [];
  const log: string[] = [];
  const update = new CameraUpdate({
    camera,
    bluetooth,
    packages,
    service,
    progress: (next) => progress.push(next),
    log: (line) => log.push(line),
  });
  return { simulator, bluetooth, service, update, progress, log };
}

describe('the camera without a card', () => {
  it('takes the version of the app over the cable once somebody presses the button on it', async () => {
    const { simulator, service, update, progress, log } = await setup({ latency: 10 });
    expect(await update.view()).toEqual({
      way: 'cable',
      sending: false,
      offered: { version: '1.2.1', file: false },
      camera: null,
    });
    expect(await update.ask()).toMatchObject({ value: { camera: { version: '1.2.0', state: 'none' } } });
    const sent = update.send();
    await expect.poll(async () => (await update.view()).sending).toBe(true);
    expect(await sent).toMatchObject({
      value: { sending: false, camera: { version: '1.2.0', state: 'offered', ours: true } },
    });
    expect(progress.at(-1)?.sent).toBe(progress.at(-1)?.total);
    expect((await service.status()).installed?.version).toBe('1.2.0');

    simulator.receiver?.press();
    expect(await update.look()).toMatchObject({ value: { camera: { state: 'written', ours: true } } });
    simulator.receiver?.restart();
    expect(await update.look()).toMatchObject({ value: { camera: null } });
    expect(await update.ask()).toMatchObject({ value: { camera: { version: '1.2.1', state: 'none' } } });
    expect((await service.status()).installed?.version).toBe('1.2.1');
    expect(log.at(-1)).toMatch(/^Camera update, question \(cable\): 1\.2\.1, none/);
  });

  it('goes over Bluetooth while the cable is out, and remembers the page when the link is gone', async () => {
    const { simulator, bluetooth, update } = await setup();
    simulator.plug(false);
    expect(await update.view()).toMatchObject({ way: null });
    expect(await update.ask()).toMatchObject({ ok: false, error: { kind: 'NO_CAMERA' } });
    expect(await bluetooth.connect('sim-0001')).toMatchObject({ ok: true });
    expect(await update.view()).toMatchObject({ way: 'bluetooth' });
    expect(await update.send()).toMatchObject({ value: { way: 'bluetooth', camera: { state: 'offered' } } });
    await bluetooth.disconnect();
    expect(await update.view()).toMatchObject({ way: null, camera: { state: 'offered' } });
  });

  it('says that a camera with an older FUREZ needs the card', async () => {
    const { update } = await setup({ runs: null });
    expect(await update.ask()).toMatchObject({ ok: false, error: { kind: 'NO_RECEIVER' } });
    expect(await update.view()).toMatchObject({ camera: null });
  });

  it('takes a test version from FUREZ.BIN or from a package, and puts it away again', async () => {
    const { update } = await setup();
    const file = path.join(folder, 'FUREZ.BIN');
    await writeFile(file, madeUpInterface({ version: '1.2.2' }));
    expect((await update.choose(file)).offered).toEqual({ version: '1.2.2', file: true });
    const archive = path.join(folder, 'test.zip');
    await writeFile(archive, releaseArchive('1.2.3', filesOf('1.2.3')));
    expect((await update.choose(archive)).offered).toEqual({ version: '1.2.3', file: true });
    expect(await update.send()).toMatchObject({ value: { camera: { state: 'offered', ours: true } } });
    expect((await update.forget()).offered).toEqual({ version: '1.2.1', file: false });

    await writeFile(file, 'something else');
    await expect(update.choose(file)).rejects.toThrow('steckt kein FUREZ');
    expect((await update.view()).offered).toEqual({ version: '1.2.1', file: false });
  });
});
