import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  rmdir,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkPackage,
  InterfaceNews,
  InterfaceReleases,
  interfaceVersion,
  newestRelease,
  openInterface,
  readZip,
  unpackRelease,
  type InterfaceMemory,
  type InterfaceRelease,
} from '@frs/application';
import { compareVersions, isVersion, madeUpInterface } from '@frs/domain';
import changesFile from '../../../../../camera/x-e5/changes.json';
import type { InterfaceStep } from '../../shared/api';
import { InterfaceCards } from './cards';
import { FolderDisks, MacDisks, parseDiskInfo, type DiskInfo, type Disks } from './disks';
import { inflateRaw, readsExfat, sha256 } from './format';
import { InterfacePackages, manifestOf } from './packages';
import { InterfaceService } from './service';
import { archiveFetch } from './sim-releases';
import { furezFile, namedFile, packageFiles, releaseArchive, zipOf } from './testing';

const BUNDLED = path.resolve(import.meta.dirname, '../../../resources/oberflaeche');

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(await realpath(tmpdir()), 'furez-oberflaeche-'));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

const pack = (version: string) => checkPackage(packageFiles(version), version);

async function bundle(root: string, version: string): Promise<void> {
  const found = pack(version);
  const target = path.join(root, version);
  await mkdir(target, { recursive: true });
  for (const [name, bytes] of Object.entries(found.files)) await writeFile(path.join(target, name), bytes);
  await writeFile(path.join(target, 'paket.json'), JSON.stringify(manifestOf(found)));
}

/** A camera's card: photos, a hidden folder, a file of ours from before. */
async function card(name = 'UNTITLED'): Promise<string> {
  const root = path.join(folder, 'Volumes', name);
  await mkdir(path.join(root, 'DCIM/100_FUJI'), { recursive: true });
  await mkdir(path.join(root, '.Spotlight-V100'), { recursive: true });
  await writeFile(path.join(root, 'DCIM/100_FUJI/DSCF0001.JPG'), 'photo');
  await writeFile(path.join(root, 'notiz.txt'), 'bleibt');
  await writeFile(path.join(root, '.Spotlight-V100/index'), 'mac');
  return root;
}

async function listing(root: string): Promise<string[]> {
  const names = await readdir(root, { recursive: true });
  return names.sort();
}

/** FolderDisks that notes what is asked of it and can fail or differ. */
class ScriptedDisks implements Disks {
  readonly calls: string[] = [];
  failing: Partial<Record<'unmount' | 'mount' | 'eject', number>> = {};
  answer: Partial<DiskInfo> = {};
  onMount: () => Promise<void> = () => Promise.resolve();

  info(root: string): Promise<DiskInfo | undefined> {
    return Promise.resolve(
      existsSync(root)
        ? { device: root, whole: 'disk9', format: 'fat', writable: true, free: 2 ** 30, ...this.answer }
        : undefined,
    );
  }
  unmount(): Promise<void> {
    return this.act('unmount');
  }
  async mount(): Promise<void> {
    await this.act('mount');
    await this.onMount();
  }
  eject(): Promise<void> {
    return this.act('eject');
  }

  private act(name: 'unmount' | 'mount' | 'eject'): Promise<void> {
    this.calls.push(name);
    const left = this.failing[name] ?? 0;
    this.failing[name] = left - 1;
    return left > 0 ? Promise.reject(new Error('busy')) : Promise.resolve();
  }
}

describe('FUREZ.BIN', () => {
  it('tells its version, and only when its sum is right', () => {
    const file = furezFile('1.1.7');
    expect(interfaceVersion(file)).toBe('1.1.7');
    expect(interfaceVersion(furezFile('0.0.0'))).toBe('');
    for (const at of [0, 5, 9, 20]) {
      const broken = file.slice();
      broken[at] = (broken[at] ?? 0) ^ 1;
      expect(interfaceVersion(broken)).toBeUndefined();
    }
    expect(interfaceVersion(file.subarray(0, 40))).toBeUndefined();
    expect(interfaceVersion(new Uint8Array(3))).toBeUndefined();
  });

  it('reads the version of a file with a name behind the program', () => {
    const named = namedFile(furezFile('1.1.10'), 'FUREZ');
    expect(interfaceVersion(named)).toBe('1.1.10');
    for (const at of [20, named.length - 28, named.length - 24]) {
      const broken = named.slice();
      broken[at] = (broken[at] ?? 0) ^ 1;
      expect(interfaceVersion(broken)).toBeUndefined();
    }
    expect(interfaceVersion(named.subarray(0, named.length - 4))).toBeUndefined();
  });

  it('takes no version from a program that is not FUREZ', () => {
    expect(interfaceVersion(namedFile(furezFile('1.1.10'), 'Bird mode'))).toBe('');
  });

  it('orders versions by number, not by letter', () => {
    expect(['1.1.10', '1.1.9', '1.2.0'].sort(compareVersions)).toEqual(['1.1.9', '1.1.10', '1.2.0']);
    expect([readsExfat('1.1.5'), readsExfat('1.1.6')]).toEqual([false, true]);
  });
});

describe('packages', () => {
  it('takes the versions from both places, newest first, and leaves broken folders out', async () => {
    const [mine, loaded] = [path.join(folder, 'app'), path.join(folder, 'geladen')];
    await bundle(mine, '1.1.7');
    await bundle(loaded, '1.1.10');
    await bundle(loaded, '1.1.9');
    await writeFile(path.join(loaded, '1.1.9/FUJIMOD.BIN'), 'something else');
    await mkdir(path.join(mine, 'kein-paket'));
    const said: string[] = [];
    const packages = new InterfacePackages(mine, loaded, (line) => said.push(line));
    expect(await packages.versions()).toEqual(['1.1.10', '1.1.7']);
    await packages.versions();
    expect(said).toEqual(['Interface 1.1.9: The package is damaged.']);
    await expect(packages.load('1.1.9')).rejects.toThrow('beschädigt');
    await expect(packages.load('../1.1.7')).rejects.toThrow('gibt es nicht');
  });

  it('refuses files that belong to another version', () => {
    expect(() => checkPackage(packageFiles('1.1.6'), '1.1.7')).toThrow('nicht die Version');
    const incomplete = packageFiles('1.1.7');
    incomplete.delete('marble_init.bin');
    expect(() => checkPackage(incomplete, '1.1.7')).toThrow('unvollständig');
  });

  it('every version that comes with the app is whole', async () => {
    const names = (await readdir(BUNDLED, { withFileTypes: true })).filter((entry) => isVersion(entry.name));
    const packages = new InterfacePackages(BUNDLED, path.join(folder, 'none'), () => undefined);
    expect(names.length).toBeGreaterThan(0);
    const untested = await packages.untested();
    const found = [...(await packages.versions()), ...(untested ? [untested] : [])];
    expect(found.sort(compareVersions)).toEqual(names.map((entry) => entry.name).sort(compareVersions));
  });

  it('keeps a version back until it has run on a camera, or has become public', async () => {
    const [mine, loaded] = [path.join(folder, 'app'), path.join(folder, 'geladen')];
    await bundle(mine, '1.1.7');
    await bundle(mine, '1.1.8');
    const manifest = path.join(mine, '1.1.8/paket.json');
    const told = JSON.parse(await readFile(manifest, 'utf8')) as object;
    await writeFile(manifest, JSON.stringify({ ...told, tested: false }));
    const packages = new InterfacePackages(mine, loaded, () => undefined);
    expect([await packages.versions(), await packages.untested()]).toEqual([['1.1.7'], '1.1.8']);
    await expect(packages.load('1.1.8')).rejects.toThrow('noch an keiner Kamera geprüft');
    await packages.keep(checkPackage(packageFiles('1.1.8'), '1.1.8'));
    expect([await packages.versions(), await packages.untested()]).toEqual([['1.1.8', '1.1.7'], undefined]);
  });
});

describe('what is new', () => {
  it('is written down for the version in the source, before that goes out', async () => {
    const source = await readFile(
      path.resolve(import.meta.dirname, '../../../../../camera/x-e5/brand.h'),
      'utf8',
    );
    expect(changesFile.versions[0]?.version).toBe(/INTERFACE_VERSION "([\d.]+)"/.exec(source)?.[1]);
  });
});

describe('public releases', () => {
  const archive = releaseArchive('1.1.9');
  const release: InterfaceRelease = {
    version: '1.1.9',
    url: 'https://github.com/teiermobi/furez/releases/download/xe5-furez-1.1.9/furez-1.1.9-xe5-1.12.zip',
    size: archive.length,
    sha256: sha256(archive),
  };
  const entry = (version: string, change: object = {}, asset: object = {}) => ({
    tag_name: `xe5-furez-${version}`,
    draft: false,
    assets: [
      {
        name: `furez-${version}-xe5-1.12.zip`,
        size: 1000,
        digest: `sha256:${'a'.repeat(64)}`,
        browser_download_url: `https://github.com/teiermobi/furez/releases/download/xe5-furez-${version}/x.zip`,
        ...asset,
      },
    ],
    ...change,
  });

  it('finds the newest one that can be checked', () => {
    const found = newestRelease([
      entry('1.1.5'),
      entry('1.1.10'),
      entry('1.1.11', {}, { digest: null }),
      entry('1.1.12', {}, { browser_download_url: 'https://example.com/x.zip' }),
      entry('1.1.13', { draft: true }),
      entry('1.1.14', {}, { size: 50_000_000 }),
      entry('1.1.15', {}, { name: 'furez-1.1.15-xe5-1.13.zip' }),
      { tag_name: 'v9.9.9', draft: false, assets: [] },
    ]);
    expect(found?.version).toBe('1.1.10');
    expect(newestRelease([])).toBeUndefined();
    expect(() => newestRelease({ message: 'rate limit' })).toThrow('nicht lesbar');
  });

  it('unpacks a whole archive and refuses a changed one', async () => {
    expect((await unpackRelease(archive, release, inflateRaw)).version).toBe('1.1.9');
    const changed = archive.slice();
    changed[100] = (changed[100] ?? 0) ^ 1;
    await expect(unpackRelease(changed, release, inflateRaw)).rejects.toThrow('unvollständig oder verändert');
  });

  it('refuses an archive whose own list does not match, even when GitHub vouches for it', async () => {
    const files = packageFiles('1.1.9');
    const root = 'furez-1.1.9-xe5-1.12/';
    const forged = zipOf(
      new Map([
        ...[...files].map(([name, bytes]): [string, Uint8Array] => [`${root}2-install/${name}`, bytes]),
        [`${root}SHA256SUMS.txt`, new TextEncoder().encode(`${'0'.repeat(64)}  2-install/FUREZ.BIN\n`)],
      ]),
    );
    const vouched = { ...release, size: forged.length, sha256: sha256(forged) };
    await expect(unpackRelease(forged, vouched, inflateRaw)).rejects.toThrow('Archiv ist beschädigt');
  });

  it('reads zip archives within limits', () => {
    const one = zipOf(new Map([['a', new Uint8Array(100)]]));
    const read = (bytes: Uint8Array, limit: number, wanted = true) =>
      readZip(bytes, () => wanted, limit, inflateRaw);
    expect(read(one, 100).get('a')).toHaveLength(100);
    expect(() => read(one, 99)).toThrow('too large');
    expect(() => read(one.subarray(0, 60), 100)).toThrow('Not a ZIP');
    expect(read(one, 100, false).size).toBe(0);
  });

  it('opens a file somebody chose: FUREZ.BIN or a whole package, and nothing else', async () => {
    const file = madeUpInterface({ version: '1.2.1', name: 'FUREZ', piece: 400 });
    expect(await openInterface(file, inflateRaw)).toEqual({ version: '1.2.1', bytes: file });
    const files = packageFiles('1.2.1').set('FUREZ.BIN', file);
    const packed = releaseArchive('1.2.1', files);
    expect(await openInterface(packed, inflateRaw)).toEqual({ version: '1.2.1', bytes: file });
    const wrong = [
      new TextEncoder().encode('a photo'),
      furezFile('1.2.1'),
      madeUpInterface({ version: '1.2.1', name: 'Bird mode' }),
      zipOf(new Map([['a', new Uint8Array(100)]])),
    ];
    for (const other of wrong)
      await expect(openInterface(other, inflateRaw)).rejects.toThrow('kein FUREZ für die Kamera');
  });

  it('says in plain words when there is no connection or no answer', async () => {
    const offline = new InterfaceReleases(() => Promise.reject(new Error('getaddrinfo')), inflateRaw);
    await expect(offline.newest()).rejects.toThrow('Keine Verbindung zu GitHub');
    const busy = new InterfaceReleases(
      () => Promise.resolve({ ok: false, status: 503, body: null }),
      inflateRaw,
    );
    await expect(busy.newest()).rejects.toThrow('antwortet gerade nicht');
  });

  it('sends nothing but a plain request', async () => {
    const seen: unknown[] = [];
    const releases = new InterfaceReleases((url, init) => {
      seen.push(url, init.headers, init.credentials);
      return archiveFetch(undefined)(url, init);
    }, inflateRaw);
    expect(await releases.newest()).toBeUndefined();
    expect(seen).toEqual([
      'https://api.github.com/repos/teiermobi/furez/releases?per_page=30',
      { 'User-Agent': 'FUREZ', Accept: 'application/json', 'Accept-Language': '*' },
      'omit',
    ]);
  });
});

describe('what macOS says about a card', () => {
  const answer = {
    DeviceNode: '/dev/disk4s1',
    ParentWholeDisk: 'disk4',
    MountPoint: '/Volumes/UNTITLED',
    FilesystemType: 'exfat',
    WritableVolume: true,
    RemovableMedia: true,
    BusProtocol: 'USB',
    FreeSpace: 1000,
  };
  const root = '/Volumes/UNTITLED';

  it('knows removable cards and nothing else', () => {
    expect(parseDiskInfo(answer, root, false)).toEqual({
      device: '/dev/disk4s1',
      whole: 'disk4',
      format: 'exfat',
      writable: true,
      free: 1000,
    });
    expect(parseDiskInfo({ ...answer, FilesystemType: 'apfs' }, root, false)?.format).toBe('other');
    expect(parseDiskInfo({ ...answer, WritableVolume: false }, root, false)?.writable).toBe(false);
    for (const wrong of [
      { ...answer, RemovableMedia: false },
      { ...answer, MountPoint: '/' },
      { ...answer, SystemImage: true },
      { ...answer, BusProtocol: 'Disk Image' },
      { ...answer, DeviceNode: '/dev/disk4s1; rm' },
      {},
    ])
      expect(parseDiskInfo(wrong, root, false)).toBeUndefined();
  });
});

describe('writing a card', () => {
  const cards = (disks: Disks) => new InterfaceCards(path.join(folder, 'Volumes'), disks, 0);

  it('writes the three files, checks them after mounting again, ejects, and leaves everything else alone', async () => {
    const root = await card();
    await writeFile(path.join(root, 'ffboot.bin'), 'large card');
    const before = await listing(root);
    const disks = new ScriptedDisks();
    const steps: InterfaceStep[] = [];
    const outcome = await cards(disks).write('UNTITLED', pack('1.1.7'), (step) => steps.push(step));
    expect(outcome).toEqual({ ejected: true, kept: 3 });
    expect(steps).toEqual(['write', 'verify', 'eject']);
    expect(disks.calls).toEqual(['unmount', 'mount', 'eject']);
    expect(await listing(root)).toEqual([...before, 'FUJIMOD.BIN', 'FUREZ.BIN', 'marble_init.bin'].sort());
    for (const [name, bytes] of packageFiles('1.1.7'))
      expect(new Uint8Array(await readFile(path.join(root, name)))).toEqual(bytes);
    expect(await readFile(path.join(root, 'ffboot.bin'), 'utf8')).toBe('large card');
    expect((await cards(disks).list())[0]?.version).toBe('1.1.7');
  });

  it('writes only what differs', async () => {
    const root = await card();
    await cards(new ScriptedDisks()).write('UNTITLED', pack('1.1.7'), () => undefined);
    const long = new Date('2026-01-01');
    for (const name of packageFiles('1.1.7').keys()) await utimes(path.join(root, name), long, long);
    await cards(new ScriptedDisks()).write('UNTITLED', pack('1.1.7'), () => undefined);
    expect((await stat(path.join(root, 'FUREZ.BIN'))).mtime).toEqual(long);
  });

  it('finds cards by their photo folder or our own name, and says what is wrong with one', async () => {
    await card('B');
    await mkdir(path.join(folder, 'Volumes/XE5START'), { recursive: true });
    await mkdir(path.join(folder, 'Volumes/Backup-Platte/Bilder'), { recursive: true });
    const disks = new ScriptedDisks();
    const list = await cards(disks).list();
    expect(list.map((entry) => [entry.id, entry.version])).toEqual([
      ['B', undefined],
      ['XE5START', undefined],
    ]);
    const [first] = list;
    const problem = (change: Partial<DiskInfo>, version = '1.1.7') =>
      cards(disks).problem({ ...first!, disk: { ...first!.disk, ...change } }, version);
    expect(problem({})).toBeUndefined();
    expect(problem({ writable: false })).toBe('locked');
    expect(problem({ format: 'other' })).toBe('format');
    expect(problem({ format: 'exfat' })).toBeUndefined();
    expect(problem({ format: 'exfat' }, '1.1.5')).toBe('format');
    expect(problem({ free: 1000 })).toBe('full');
    disks.answer = { writable: false };
    await expect(cards(disks).write('B', pack('1.1.7'), () => undefined)).rejects.toThrow('nicht schreiben');
    await expect(cards(disks).write('../B', pack('1.1.7'), () => undefined)).rejects.toThrow('nicht mehr da');
    expect(disks.calls).toEqual([]);
  });

  it('stops when the card reads back differently', async () => {
    const root = await card();
    const disks = new ScriptedDisks();
    disks.onMount = () => writeFile(path.join(root, 'FUREZ.BIN'), 'worn out');
    await expect(cards(disks).write('UNTITLED', pack('1.1.7'), () => undefined)).rejects.toThrow(
      'nicht, was geschrieben wurde',
    );
    expect(disks.calls).not.toContain('eject');
  });

  it('stops when another file changed meanwhile, or another card sits in its place', async () => {
    const root = await card();
    const disks = new ScriptedDisks();
    disks.onMount = () => rm(path.join(root, 'notiz.txt'));
    await expect(cards(disks).write('UNTITLED', pack('1.1.7'), () => undefined)).rejects.toThrow(
      'andere Dateien',
    );
    const swapped = new ScriptedDisks();
    swapped.onMount = () => {
      swapped.answer = { device: '/dev/disk77s1' };
      return Promise.resolve();
    };
    await expect(cards(swapped).write('UNTITLED', pack('1.1.7'), () => undefined)).rejects.toThrow(
      'nicht wieder anmelden',
    );
  });

  it('tries again when macOS is still busy with the card, and does not mind a failed eject', async () => {
    await card();
    const disks = new ScriptedDisks();
    disks.failing = { unmount: 4, mount: 1, eject: 5 };
    expect(await cards(disks).write('UNTITLED', pack('1.1.7'), () => undefined)).toEqual({
      ejected: false,
      kept: 2,
    });
    disks.failing = { unmount: 5 };
    await expect(cards(disks).write('UNTITLED', pack('1.1.7'), () => undefined)).rejects.toThrow(
      'hält die Karte fest',
    );
  });

  it('does not write over a folder that has one of our names', async () => {
    const root = await card();
    await mkdir(path.join(root, 'FUREZ.BIN'));
    await expect(
      cards(new ScriptedDisks()).write('UNTITLED', pack('1.1.7'), () => undefined),
    ).rejects.toThrow('etwas anderes');
  });
});

describe('the service', () => {
  function service(archive?: string) {
    let memory: InterfaceMemory = {};
    const steps: InterfaceStep[] = [];
    const cards = new InterfaceCards(path.join(folder, 'Volumes'), new FolderDisks(), 0);
    return {
      steps,
      service: new InterfaceService({
        packages: new InterfacePackages(
          path.join(folder, 'app'),
          path.join(folder, 'geladen'),
          () => undefined,
        ),
        cards,
        news: new InterfaceNews({
          releases: new InterfaceReleases(archiveFetch(archive), inflateRaw),
          store: { get: () => Promise.resolve(memory), set: (next) => Promise.resolve((memory = next)) },
          clock: { now: () => new Date('2026-12-29T10:00:00Z') },
          bundled: changesFile,
        }),
        step: (step) => steps.push(step),
        log: () => undefined,
      }),
    };
  }

  it('goes from an old card to a new version, over the net and onto the camera', async () => {
    const root = await card();
    await writeFile(path.join(root, 'FUREZ.BIN'), furezFile('1.1.5'));
    await bundle(path.join(folder, 'app'), '1.1.7');
    const archive = path.join(folder, 'furez-1.1.9-xe5-1.12.zip');
    await writeFile(archive, releaseArchive('1.1.9'));
    const { service: subject, steps } = service(archive);

    expect(await subject.status()).toEqual({
      available: '1.1.7',
      untested: null,
      online: null,
      checkedAt: null,
      installed: null,
      cards: [{ id: 'UNTITLED', name: 'UNTITLED', version: '1.1.5', ahead: false, problem: null }],
    });
    await expect(subject.download()).rejects.toThrow('keine neuere');
    const checked = await subject.check();
    expect(checked.online?.version).toBe('1.1.9');
    expect(checked.checkedAt).toBe('2026-12-29T10:00:00.000Z');
    const loaded = await subject.download();
    expect([loaded.available, loaded.online]).toEqual(['1.1.9', null]);

    const writing = subject.write('UNTITLED');
    await expect(subject.write('UNTITLED')).rejects.toThrow('schon eine Karte');
    expect(await writing).toEqual({ version: '1.1.9', ejected: true, kept: 2 });
    expect(steps).toEqual(['write', 'verify', 'eject']);
    expect((await subject.status()).cards).toEqual([]);
    expect((await subject.confirm('1.1.9')).installed?.version).toBe('1.1.9');
    expect((await subject.check()).installed?.version).toBe('1.1.9');
  });

  it('never puts a card back to an older version', async () => {
    const root = await card();
    await writeFile(path.join(root, 'FUREZ.BIN'), furezFile('1.1.8'));
    await bundle(path.join(folder, 'app'), '1.1.7');
    const { service: subject } = service();
    expect((await subject.status()).cards[0]?.ahead).toBe(true);
    await expect(subject.write('UNTITLED')).rejects.toThrow('schon eine neuere Version');
    expect(interfaceVersion(new Uint8Array(await readFile(path.join(root, 'FUREZ.BIN'))))).toBe('1.1.8');
  });

  it('says so when no version is there', async () => {
    await card();
    const { service: subject } = service();
    expect((await subject.check()).available).toBeNull();
    await expect(subject.write('UNTITLED')).rejects.toThrow('keine Version');
  });
});

/*
 * The same way on a real FAT volume: a disk image, made and thrown away here. Only on demand, because it mounts
 * something: FRS_DISK_IMAGE_TEST=1 npx vitest run interface
 */
describe.runIf(process.env.FRS_DISK_IMAGE_TEST === '1')('a real volume', () => {
  const run = promisify(execFile);
  it.each(['FAT32', 'ExFAT'])(
    '%s: writes, mounts again, compares and ejects',
    { timeout: 120_000 },
    async (format) => {
      const image = path.join(folder, 'karte.dmg');
      const volumes = path.join(folder, 'Volumes');
      const root = path.join(volumes, 'XE5START');
      await mkdir(volumes, { recursive: true });
      await run('hdiutil', [
        'create',
        '-size',
        '60m',
        '-fs',
        format,
        '-volname',
        'XE5START',
        '-layout',
        'MBRSPUD',
        image,
      ]);
      await run('hdiutil', ['attach', image, '-nobrowse', '-mountroot', volumes]);
      try {
        await mkdir(path.join(root, 'DCIM/100_FUJI'), { recursive: true });
        await writeFile(path.join(root, 'DCIM/100_FUJI/DSCF0001.JPG'), 'photo');
        const packages = new InterfacePackages(BUNDLED, path.join(folder, 'none'), () => undefined);
        const [newest] = await packages.versions();
        const cards = new InterfaceCards(volumes, new MacDisks(true));
        expect((await cards.list()).map((entry) => [entry.id, entry.disk.format, entry.version])).toEqual([
          ['XE5START', format === 'FAT32' ? 'fat' : 'exfat', undefined],
        ]);
        const outcome = await cards.write('XE5START', await packages.load(newest!), () => undefined);
        expect(outcome).toEqual({ ejected: true, kept: 1 });
        // Gone from the Mac: only the empty place it was mounted at is left.
        expect(await readdir(root)).toEqual([]);
        await rmdir(root);

        await run('hdiutil', ['attach', image, '-nobrowse', '-mountroot', volumes]);
        const names = (await listing(root)).filter((name) => !name.startsWith('.fseventsd'));
        expect(names.filter((name) => /BIN|bin/.test(name))).toEqual([
          'FUJIMOD.BIN',
          'FUREZ.BIN',
          'marble_init.bin',
        ]);
        expect(interfaceVersion(new Uint8Array(await readFile(path.join(root, 'FUREZ.BIN'))))).toBe(newest);
        await cp(root, path.join(folder, 'kopie'), { recursive: true });
      } finally {
        await run('hdiutil', ['detach', root, '-force']).catch(() => undefined);
      }
    },
  );
});
