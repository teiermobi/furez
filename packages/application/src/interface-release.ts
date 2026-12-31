import { compareVersions, readInterfaceFile } from '@frs/domain';
import { downloadBytes, NoFile, TooLong, type OpenUrl } from './download';

/*
 * The public releases of FUREZ for the camera. Only read, without any account, and nothing about the device or its
 * owner is sent. What comes back is untrusted: the archive has to match the SHA-256 GitHub states for it, its files
 * have to match the list inside, and FUREZ.BIN its own sums and version.
 */

/** The only camera and firmware FUREZ runs on. */
export const INTERFACE_FOR = { model: 'X-E5', firmware: '1.12' } as const;

/** The files of a package, in the order they are written on a card: the one the camera starts from comes last. */
export const PACKAGE_FILES = ['FUREZ.BIN', 'FUJIMOD.BIN', 'marble_init.bin'] as const;
export type PackageFile = (typeof PACKAGE_FILES)[number];

export interface InterfacePackage {
  version: string;
  files: Record<PackageFile, Uint8Array>;
}

export interface InterfaceRelease {
  version: string;
  url: string;
  size: number;
  sha256: string;
}

/** What each platform brings along: raw deflate, which gives up when more than `limit` bytes come out. */
export type InflateRaw = (bytes: Uint8Array, limit: number) => Uint8Array;

const PROBLEMS = {
  incomplete: 'Das Paket ist unvollständig.',
  damaged: 'Das Paket ist beschädigt.',
  otherVersion: 'Das Paket ist nicht die Version, die es angibt.',
  listUnreadable: 'Die Liste der Versionen ist nicht lesbar.',
  downloadChanged: 'Der Download ist unvollständig oder verändert.',
  archiveDamaged: 'Das Archiv ist beschädigt.',
  noAnswer: 'GitHub antwortet gerade nicht.',
  offline: 'Keine Verbindung zu GitHub.',
  tooLarge: 'Die Antwort ist zu groß.',
  noInterface: 'In dieser Datei steckt kein FUREZ für die Kamera.',
} as const;
export type InterfaceProblem = keyof typeof PROBLEMS;

/** A failure a person can act on; the message is what a window shows. */
export class InterfaceError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

/** One of the failures of this file, by its name for an app with sentences of its own. */
export class ReleaseError extends InterfaceError {
  constructor(
    readonly problem: InterfaceProblem,
    detail?: string,
  ) {
    super(PROBLEMS[problem], detail);
  }
}

const REPOSITORY = 'teiermobi/furez';
const tagOf = (version: string): string => `xe5-furez-${version}`;
/** What is new, as the file stood when that version was made public. */
const changesUrl = (version: string): string =>
  `https://raw.githubusercontent.com/${REPOSITORY}/${tagOf(version)}/camera/x-e5/changes.json`;
const LIST = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`;
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download/`;
const TAG = /^xe5-furez-(\d{1,2}\.\d{1,2}\.\d{1,2})$/;
const MAX_ARCHIVE = 4 * 1024 * 1024;
/** Some hundred versions. */
const MAX_CHANGES = 512 * 1024;
/** Far above any real file of a package. */
export const MAX_PACKAGE_FILE = 1024 * 1024;
const PATIENCE_MS = 20_000;

const folderOf = (version: string): string => `furez-${version}-xe5-${INTERFACE_FOR.firmware}`;

export async function sha256Of(bytes: Uint8Array): Promise<string> {
  // A copy: some platforms take the whole buffer behind a view.
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const fields = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/** The newest release with a package for this camera's firmware and a checksum to hold it against. */
export function newestRelease(json: unknown): InterfaceRelease | undefined {
  if (!Array.isArray(json)) throw new ReleaseError('listUnreadable');
  const found = json.flatMap((entry): InterfaceRelease[] => {
    const { tag_name: tag, draft, assets } = fields(entry);
    const version = typeof tag === 'string' ? TAG.exec(tag)?.[1] : undefined;
    if (version === undefined || draft !== false || !Array.isArray(assets)) return [];
    const asset = assets.map(fields).find(({ name }) => name === `${folderOf(version)}.zip`);
    if (!asset) return [];
    const { size, digest, browser_download_url: url } = asset;
    const sha256 = typeof digest === 'string' ? /^sha256:([0-9a-f]{64})$/.exec(digest)?.[1] : undefined;
    if (sha256 === undefined || typeof size !== 'number' || size > MAX_ARCHIVE) return [];
    return typeof url === 'string' && url.startsWith(DOWNLOADS) ? [{ version, url, size, sha256 }] : [];
  });
  return found.sort((a, b) => compareVersions(b.version, a.version))[0];
}

/** Checks the three files against each other and puts them together; `version` is what the outside claims. */
export function checkPackage(files: ReadonlyMap<string, Uint8Array>, version: string): InterfacePackage {
  const part = (name: PackageFile): Uint8Array => {
    const bytes = files.get(name);
    if (!bytes || bytes.length === 0 || bytes.length > MAX_PACKAGE_FILE)
      throw new ReleaseError('incomplete', `${name} is missing or has a wrong size`);
    return bytes;
  };
  const complete = {
    'FUREZ.BIN': part('FUREZ.BIN'),
    'FUJIMOD.BIN': part('FUJIMOD.BIN'),
    'marble_init.bin': part('marble_init.bin'),
  } satisfies Record<PackageFile, Uint8Array>;
  const found = interfaceVersion(complete['FUREZ.BIN']);
  if (found === undefined) throw new ReleaseError('damaged', 'checksum of FUREZ.BIN');
  if (found !== version) throw new ReleaseError('otherVersion', `${found} instead of ${version}`);
  return { version, files: complete };
}

/**
 * The version of a whole and undamaged FUREZ.BIN; undefined when it is neither, "" when it does not tell or when it
 * holds another program for the same installer.
 */
export function interfaceVersion(bytes: Uint8Array): string | undefined {
  const file = readInterfaceFile(bytes);
  return file && (file.name === '' || file.name === 'FUREZ') ? file.version : file && '';
}

/** Takes the install files out of a downloaded archive, after every check there is. */
export async function unpackRelease(
  archive: Uint8Array,
  release: InterfaceRelease,
  inflateRaw: InflateRaw,
): Promise<InterfacePackage> {
  if (archive.length !== release.size || (await sha256Of(archive)) !== release.sha256)
    throw new ReleaseError('downloadChanged', 'SHA-256 of the archive');
  return packageIn(archive, release.version, inflateRaw);
}

async function packageIn(
  archive: Uint8Array,
  version: string,
  inflateRaw: InflateRaw,
): Promise<InterfacePackage> {
  const list = `${folderOf(version)}/SHA256SUMS.txt`;
  const wanted = new Map<string, string>(
    PACKAGE_FILES.map((name) => [`${folderOf(version)}/2-install/${name}`, name]),
  );
  const entries = unzip(archive, (name) => name === list || wanted.has(name), inflateRaw);
  const sums = new Map(
    new TextDecoder()
      .decode(entries.get(list) ?? new Uint8Array(0))
      .split('\n')
      .map((line) => /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim()))
      .filter((match) => match !== null)
      .map((match) => [match[2] ?? '', match[1] ?? '']),
  );
  const files = new Map<string, Uint8Array>();
  for (const [entry, name] of wanted) {
    const bytes = entries.get(entry);
    if (!bytes || sums.get(`2-install/${name}`) !== (await sha256Of(bytes)))
      throw new ReleaseError('archiveDamaged', `checksum of ${name}`);
    files.set(name, bytes);
  }
  return checkPackage(files, version);
}

/** A FUREZ.BIN somebody chose as a file, or the one in the package of a release. */
export async function openInterface(
  file: Uint8Array,
  inflateRaw: InflateRaw,
): Promise<{ version: string; bytes: Uint8Array }> {
  const zipped = file[0] === 0x50 && file[1] === 0x4b;
  let bytes = file;
  if (zipped) {
    let version: string | undefined;
    unzip(
      file,
      (name) => {
        version ??= /^furez-(\d{1,2}\.\d{1,2}\.\d{1,2})-xe5-1\.12\/2-install\/FUREZ\.BIN$/.exec(name)?.[1];
        return false;
      },
      inflateRaw,
    );
    if (version === undefined) throw new ReleaseError('noInterface');
    bytes = (await packageIn(file, version, inflateRaw)).files['FUREZ.BIN'];
  }
  const version = interfaceVersion(bytes);
  if (!version || readInterfaceFile(bytes)?.forFlash !== true) throw new ReleaseError('noInterface');
  return { version, bytes };
}

/** Where the newest version comes from: GitHub, or something made up in a simulator. */
export interface ReleaseSource {
  newest(): Promise<InterfaceRelease | undefined>;
  /** The text of changes.json that belongs to a version. */
  changes(version: string): Promise<string>;
  /** Its files, after every check there is. */
  download(release: InterfaceRelease): Promise<InterfacePackage>;
}

export class InterfaceReleases implements ReleaseSource {
  constructor(
    private readonly open: OpenUrl,
    private readonly inflateRaw: InflateRaw,
  ) {}

  async newest(): Promise<InterfaceRelease | undefined> {
    const bytes = await this.get(LIST);
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new ReleaseError('listUnreadable');
    }
    return newestRelease(json);
  }

  async changes(version: string): Promise<string> {
    return new TextDecoder().decode(await this.get(changesUrl(version), MAX_CHANGES));
  }

  async download(release: InterfaceRelease): Promise<InterfacePackage> {
    return unpackRelease(await this.get(release.url), release, this.inflateRaw);
  }

  private async get(url: string, bytes = MAX_ARCHIVE): Promise<Uint8Array> {
    try {
      return await downloadBytes(this.open, url, { bytes, milliseconds: PATIENCE_MS });
    } catch (error) {
      const detail = error instanceof Error ? error.message : undefined;
      if (error instanceof TooLong) throw new ReleaseError('tooLarge', detail);
      throw new ReleaseError(error instanceof NoFile ? 'noAnswer' : 'offline', detail);
    }
  }
}

function unzip(
  archive: Uint8Array,
  wanted: (name: string) => boolean,
  inflateRaw: InflateRaw,
): Map<string, Uint8Array> {
  try {
    return readZip(archive, wanted, MAX_PACKAGE_FILE, inflateRaw);
  } catch (error) {
    throw new ReleaseError('archiveDamaged', error instanceof Error ? error.message : undefined);
  }
}

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRIES = 200;
const STORED = 0;
const DEFLATED = 8;

/**
 * Reads a small ZIP that is already in memory: the files `wanted` says yes to, by name. Names from the archive are only
 * compared, never used as a path, and every size is limited, so an archive from the net can neither write anywhere nor
 * fill the memory. Throws on anything that is not a plain, whole archive.
 */
export function readZip(
  archive: Uint8Array,
  wanted: (name: string) => boolean,
  maxFile: number,
  inflateRaw: InflateRaw,
): Map<string, Uint8Array> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const half = (at: number): number => view.getUint16(at, true);
  const word = (at: number): number => view.getUint32(at, true);
  let end = archive.length - 22;
  while (end >= 0 && word(end) !== END) end--;
  if (end < 0) throw new Error('Not a ZIP archive');
  const entries = half(end + 10);
  if (entries > MAX_ENTRIES) throw new Error('Too many files in the archive');
  let at = word(end + 16);
  const files = new Map<string, Uint8Array>();
  for (let index = 0; index < entries; index++) {
    if (word(at) !== CENTRAL) throw new Error('Damaged archive');
    const method = half(at + 10);
    const packed = word(at + 20);
    const size = word(at + 24);
    const nameLength = half(at + 28);
    const local = word(at + 42);
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + half(at + 30) + half(at + 32);
    if (!wanted(name)) continue;
    if (files.has(name)) throw new Error('File twice in the archive');
    if (size > maxFile || packed > maxFile) throw new Error('File in the archive is too large');
    if (word(local) !== LOCAL) throw new Error('Damaged archive');
    const start = local + 30 + half(local + 26) + half(local + 28);
    const data = archive.subarray(start, start + packed);
    if (method !== STORED && method !== DEFLATED) throw new Error('Unknown compression in the archive');
    const plain = method === STORED ? data : inflateRaw(data, maxFile);
    if (data.length !== packed || plain.length !== size) throw new Error('Damaged archive');
    files.set(name, plain.slice());
  }
  return files;
}
