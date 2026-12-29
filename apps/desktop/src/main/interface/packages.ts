import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { messages, say, TABLES } from '../../shared/i18n';
import {
  CAMERA_FIRMWARE,
  CAMERA_MODEL,
  compareVersions,
  interfaceVersion,
  InterfaceError,
  isVersion,
  PACKAGE_FILES,
  sha256,
  type PackageFile,
} from './format';

/*
 * Where the versions of the interface lie: one folder per version, named like it, with the three files and
 * paket.json (sizes and SHA-256). A new version is a new folder, nothing else. The app brings some along; checked
 * downloads go into a second place in the user-data folder.
 */

export const MANIFEST = 'paket.json';
/** Far above any real file of a package. */
export const MAX_FILE = 1024 * 1024;

const manifestSchema = z.object({
  schema: z.literal(1),
  version: z.string().refine(isVersion),
  camera: z.string(),
  firmware: z.string(),
  /** false until the version has run on a real camera; the app does not offer it before. */
  tested: z.boolean().default(true),
  files: z.record(z.enum(PACKAGE_FILES), z.object({ size: z.number(), sha256: z.string().length(64) })),
});

export interface InterfacePackage {
  version: string;
  files: Record<PackageFile, Uint8Array>;
}

/** One value for each file of a package; which files those are stands in PACKAGE_FILES alone. */
const forEachFile = <T>(value: (name: PackageFile) => T): Record<PackageFile, T> =>
  Object.fromEntries(PACKAGE_FILES.map((name) => [name, value(name)])) as Record<PackageFile, T>;

/** Checks the three files against each other and puts them together; `version` is what the outside claims. */
export function checkPackage(files: ReadonlyMap<string, Uint8Array>, version: string): InterfacePackage {
  const part = (name: PackageFile): Uint8Array => {
    const bytes = files.get(name);
    if (!bytes || bytes.length === 0 || bytes.length > MAX_FILE)
      throw new InterfaceError(
        messages.interface.packageIncomplete,
        `${name} is missing or has a wrong size`,
      );
    return bytes;
  };
  const complete = forEachFile(part);
  const found = interfaceVersion(complete['FUREZ.BIN']);
  if (found === undefined)
    throw new InterfaceError(messages.interface.packageDamaged, 'checksum of FUREZ.BIN');
  if (found !== version)
    throw new InterfaceError(messages.interface.packageVersion, `${found} instead of ${version}`);
  return { version, files: complete };
}

export class InterfacePackages {
  /** What was already said about a folder that is not whole. */
  private readonly told = new Set<string>();

  constructor(
    /** Comes with the app. */
    private readonly bundled: string,
    /** Checked downloads. */
    private readonly downloaded: string,
    private readonly log: (message: string) => void,
  ) {}

  /** Every version that may go on a card, newest first. */
  async versions(): Promise<string[]> {
    return (await this.all()).filter((entry) => entry.tested).map((entry) => entry.version);
  }

  /** The newest version still waiting for its test on a camera, when it is newer than all others. */
  async untested(): Promise<string | undefined> {
    const [newest] = await this.all();
    return newest && !newest.tested ? newest.version : undefined;
  }

  /** Newest first. Folders that are not whole are named in the log and left out. */
  private async all(): Promise<{ version: string; tested: boolean }[]> {
    const found = new Set<string>();
    for (const root of [this.bundled, this.downloaded]) {
      const names = await readdir(root).catch(() => []);
      for (const name of names) if (isVersion(name)) found.add(name);
    }
    const good: { version: string; tested: boolean }[] = [];
    for (const version of found) {
      const loaded = await this.find(version).catch((error: unknown) => {
        const line = `Interface ${version}: ${error instanceof Error ? say(error.message, TABLES.en) : String(error)}`;
        if (!this.told.has(line)) this.log(line);
        this.told.add(line);
        return undefined;
      });
      if (loaded) good.push({ version, tested: loaded.tested });
    }
    return good.sort((a, b) => compareVersions(b.version, a.version));
  }

  /** Reads one version that may go on a card and checks it byte for byte against its paket.json. */
  async load(version: string): Promise<InterfacePackage> {
    const { found, tested } = await this.find(version);
    if (!tested) throw new InterfaceError(messages.interface.untested, version);
    return found;
  }

  private async find(version: string): Promise<{ found: InterfacePackage; tested: boolean }> {
    if (!isVersion(version)) throw new InterfaceError(messages.interface.noSuchVersion);
    let failure: unknown;
    let untested: { found: InterfacePackage; tested: boolean } | undefined;
    for (const root of [this.bundled, this.downloaded]) {
      try {
        const entry = await this.read(path.join(root, version), version);
        // A version that came with the app untested and was made public later: the public one counts.
        if (entry.tested) return entry;
        untested ??= entry;
      } catch (error) {
        // The one that says more than "no such folder" is worth telling.
        if (!failure || error instanceof InterfaceError) failure = error;
      }
    }
    if (untested) return untested;
    throw failure instanceof InterfaceError
      ? failure
      : new InterfaceError(messages.interface.noSuchVersion, version);
  }

  /** Keeps a checked download. The folder appears at once and whole, or not at all. */
  async keep(found: InterfacePackage): Promise<void> {
    const target = path.join(this.downloaded, found.version);
    const temporary = path.join(this.downloaded, `.neu-${found.version}-${process.pid}-${Date.now()}`);
    await mkdir(temporary, { recursive: true });
    for (const name of PACKAGE_FILES) await writeFile(path.join(temporary, name), found.files[name]);
    await writeFile(path.join(temporary, MANIFEST), `${JSON.stringify(manifestOf(found), null, 2)}\n`);
    // Only a folder that is not whole can be in the way: a whole one would not have been loaded again.
    await rm(target, { recursive: true, force: true });
    await rename(temporary, target);
  }

  private async read(folder: string, version: string): Promise<{ found: InterfacePackage; tested: boolean }> {
    const manifest = manifestSchema.safeParse(
      JSON.parse(await readFile(path.join(folder, MANIFEST), 'utf8')) as unknown,
    );
    if (!manifest.success) throw new InterfaceError(messages.interface.packageDamaged, MANIFEST);
    const { data } = manifest;
    if (data.version !== version || data.camera !== CAMERA_MODEL || data.firmware !== CAMERA_FIRMWARE)
      throw new InterfaceError(messages.interface.packageCamera, `${data.camera} ${data.firmware}`);
    const files = new Map<string, Uint8Array>();
    for (const name of PACKAGE_FILES) {
      const bytes = new Uint8Array(await readFile(path.join(folder, name)));
      const expected = data.files[name];
      if (bytes.length !== expected.size || sha256(bytes) !== expected.sha256)
        throw new InterfaceError(messages.interface.packageDamaged, `checksum of ${name}`);
      files.set(name, bytes);
    }
    return { found: checkPackage(files, version), tested: data.tested };
  }
}

export function manifestOf(found: InterfacePackage): z.infer<typeof manifestSchema> {
  const entry = (name: PackageFile) => ({
    size: found.files[name].length,
    sha256: sha256(found.files[name]),
  });
  return {
    schema: 1,
    version: found.version,
    camera: CAMERA_MODEL,
    firmware: CAMERA_FIRMWARE,
    tested: true,
    files: forEachFile(entry),
  };
}
