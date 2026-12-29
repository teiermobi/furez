import { z } from 'zod';
import { messages } from '../../shared/i18n';
import { CAMERA_FIRMWARE, compareVersions, InterfaceError, PACKAGE_FILES, sha256 } from './format';
import { checkPackage, MAX_FILE, type InterfacePackage } from './packages';
import { readZip } from './zip';

/*
 * The public releases of the interface. Only read, without any account, and nothing about this Mac or its owner is
 * sent. What comes back is untrusted: the archive has to match the SHA-256 GitHub states for it, its files have to
 * match the list inside, and FUREZ.BIN its own sum and version.
 */

const REPOSITORY = 'teiermobi/furez';
const LIST = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`;
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download/`;
const HEADERS = { 'User-Agent': 'release-check', Accept: 'application/vnd.github+json' };
const TAG = /^xe5-furez-(\d{1,2}\.\d{1,2}\.\d{1,2})$/;
const MAX_ARCHIVE = 4 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

const releaseSchema = z.array(
  z.object({
    tag_name: z.string(),
    draft: z.boolean(),
    assets: z.array(
      z.object({
        name: z.string(),
        size: z.number(),
        digest: z.string().nullish(),
        browser_download_url: z.string(),
      }),
    ),
  }),
);

export interface InterfaceRelease {
  version: string;
  url: string;
  size: number;
  sha256: string;
}

export type Fetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

/** The newest release with a package for this camera's firmware and a checksum to hold it against. */
export function newestRelease(json: unknown): InterfaceRelease | undefined {
  const parsed = releaseSchema.safeParse(json);
  if (!parsed.success) throw new InterfaceError(messages.interface.listUnreadable);
  const found = parsed.data.flatMap((release): InterfaceRelease[] => {
    const version = TAG.exec(release.tag_name)?.[1];
    if (version === undefined || release.draft) return [];
    const asset = release.assets.find(
      (entry) => entry.name === `furez-${version}-xe5-${CAMERA_FIRMWARE}.zip`,
    );
    const digest = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1];
    if (!asset || digest === undefined) return [];
    if (!asset.browser_download_url.startsWith(DOWNLOADS) || asset.size > MAX_ARCHIVE) return [];
    return [{ version, url: asset.browser_download_url, size: asset.size, sha256: digest }];
  });
  return found.sort((a, b) => compareVersions(b.version, a.version))[0];
}

/** Takes the install files out of a downloaded archive, after every check there is. */
export function unpackRelease(archive: Uint8Array, release: InterfaceRelease): InterfacePackage {
  if (archive.length !== release.size || sha256(archive) !== release.sha256)
    throw new InterfaceError(messages.interface.downloadChanged, 'SHA-256 of the archive');
  const root = `furez-${release.version}-xe5-${CAMERA_FIRMWARE}/`;
  const list = `${root}SHA256SUMS.txt`;
  const wanted = new Map<string, string>(PACKAGE_FILES.map((name) => [`${root}2-install/${name}`, name]));
  let entries: Map<string, Uint8Array>;
  try {
    entries = readZip(archive, (name) => name === list || wanted.has(name), MAX_FILE);
  } catch (error) {
    throw new InterfaceError(
      messages.interface.archiveDamaged,
      error instanceof Error ? error.message : undefined,
    );
  }
  const sums = new Map(
    new TextDecoder()
      .decode(entries.get(list) ?? new Uint8Array())
      .split('\n')
      .map((line) => /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim()))
      .filter((match) => match !== null)
      .map((match) => [match[2] ?? '', match[1] ?? '']),
  );
  const files = new Map<string, Uint8Array>();
  for (const [entry, name] of wanted) {
    const bytes = entries.get(entry);
    if (!bytes || sums.get(`2-install/${name}`) !== sha256(bytes))
      throw new InterfaceError(messages.interface.archiveDamaged, `checksum of ${name}`);
    files.set(name, bytes);
  }
  return checkPackage(files, release.version);
}

export class InterfaceReleases {
  constructor(private readonly fetch: Fetch) {}

  async newest(): Promise<InterfaceRelease | undefined> {
    const bytes = await this.get(LIST, MAX_ARCHIVE);
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new InterfaceError(messages.interface.listUnreadable);
    }
    return newestRelease(json);
  }

  async download(release: InterfaceRelease): Promise<InterfacePackage> {
    return unpackRelease(await this.get(release.url, MAX_ARCHIVE), release);
  }

  private async get(url: string, limit: number): Promise<Uint8Array> {
    let bytes: ArrayBuffer;
    try {
      const reply = await this.fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!reply.ok) throw new InterfaceError(messages.interface.noAnswer, `HTTP ${reply.status}`);
      bytes = await reply.arrayBuffer();
    } catch (error) {
      if (error instanceof InterfaceError) throw error;
      throw new InterfaceError(
        messages.interface.offline,
        error instanceof Error ? error.message : undefined,
      );
    }
    if (bytes.byteLength > limit) throw new InterfaceError(messages.interface.answerTooLarge);
    return new Uint8Array(bytes);
  }
}
