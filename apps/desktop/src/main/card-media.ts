import { execFile } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { copyFile, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { err, ok, type Result } from '@frs/domain';
import {
  cameraError,
  formatOf,
  rafPreview,
  type CameraError,
  type CameraFile,
  type MediaPort,
} from '@frs/application';

/*
 * A memory card as macOS mounts it, from the Mac's card reader or any other. The photos are in DCIM/<folder>/, as
 * on every camera card. Read-only like the camera's card: files are read and
 * copied, never written, renamed or deleted there.
 *
 * Thumbnails are made with sips, out of process. macOS's own QuickLook is no help here: it pads every thumbnail to
 * a square and shows a program icon for RAWs it does not know yet. For a RAF the JPEG the camera put inside it is
 * used, which every RAF has. sips keeps the orientation tag without turning the pixels, for every file alike, so the
 * ShotService turns them all the same way.
 */

const DCIM = 'DCIM';
const RAW = /\.(raf|dng)$/i;
/** Before this, a file time is a card's "no date" (FAT counts from 1980). */
const FAT_EPOCH_MS = Date.UTC(1980, 0, 2);
/** As much as one read hands out: the ShotService reads larger parts in pieces. */
const MAX_READ = 8 * 1024 * 1024;
const RAF_HEADER_BYTES = 4096;
/** An embedded JPEG larger than this is not a preview. */
const MAX_EMBEDDED = 64 * 1024 * 1024;
const run = promisify(execFile);

export interface CardVolume {
  /** "/Volumes/Untitled" */
  root: string;
  /** The volume's name, as the Finder shows it. */
  name: string;
}

/** Mounted volumes with a DCIM folder at the top: camera cards. The start-up disk is a link there and is skipped. */
export async function cardVolumes(volumesRoot: string): Promise<CardVolume[]> {
  const entries = await readdir(volumesRoot, { withFileTypes: true }).catch(() => []);
  const found: CardVolume[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    const root = path.join(volumesRoot, entry.name);
    const dcim = await stat(path.join(root, DCIM)).catch(() => undefined);
    if (dcim?.isDirectory()) found.push({ root, name: entry.name });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

function code(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined;
}

export class FolderMedia implements MediaPort {
  private readonly paths = new Map<number, string>();
  private readonly handles = new Map<string, number>();
  private next = 1;

  constructor(private readonly root: string) {}

  /** Every photo and film in DCIM/<folder>/. A file keeps its handle for as long as the card stays. */
  async list(): Promise<Result<CameraFile[], CameraError>> {
    const dcim = path.join(this.root, DCIM);
    let folders;
    try {
      folders = await readdir(dcim, { withFileTypes: true });
    } catch {
      return err(this.gone());
    }
    const files: CameraFile[] = [];
    for (const folder of folders) {
      if (!folder.isDirectory() || folder.name.startsWith('.')) continue;
      const dir = path.join(dcim, folder.name);
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        // "._DSCF0001.JPG" and the like are the Finder's notes, not photos.
        if (!entry.isFile() || entry.name.startsWith('.') || !formatOf(entry.name)) continue;
        const file = path.join(dir, entry.name);
        const info = await stat(file).catch(() => undefined);
        if (!info) continue;
        const time = info.birthtimeMs > FAT_EPOCH_MS ? info.birthtime : info.mtime;
        files.push({
          handle: this.handleOf(file),
          name: entry.name,
          size: info.size,
          created: time.toISOString(),
          raw: RAW.test(entry.name),
        });
      }
    }
    return ok(files);
  }

  /** A JPEG at most `maxPixels` on the long side, orientation tag kept, pixels not turned. */
  async thumbnail(handle: number, maxPixels = 160): Promise<Result<Uint8Array, CameraError>> {
    const file = this.paths.get(handle);
    if (!file) return err(this.missing());
    const temp = await mkdtemp(path.join(os.tmpdir(), 'furez-karte-'));
    try {
      let source = file;
      if (RAW.test(file)) {
        const embedded = await this.embeddedJpeg(handle);
        if (!embedded.ok) return embedded;
        source = path.join(temp, 'eingebettet.jpg');
        await writeFile(source, embedded.value);
      }
      const out = path.join(temp, 'klein.jpg');
      await run(
        '/usr/bin/sips',
        ['-Z', String(maxPixels), '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', source, '--out', out],
        { timeout: 30_000 },
      );
      return ok(new Uint8Array(await readFile(out)));
    } catch (error) {
      return err(this.failure(error, 'Kein Vorschaubild für diese Datei.'));
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  async read(handle: number, offset: number, length: number): Promise<Result<Uint8Array, CameraError>> {
    const file = this.paths.get(handle);
    if (!file) return err(this.missing());
    const wanted = Math.max(0, Math.min(length, MAX_READ));
    let handleOnDisk;
    try {
      handleOnDisk = await open(file, 'r');
      const buffer = Buffer.alloc(wanted);
      const { bytesRead } = await handleOnDisk.read(buffer, 0, wanted, offset);
      return ok(new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead));
    } catch (error) {
      return err(this.failure(error, 'Die Datei lässt sich nicht lesen.'));
    } finally {
      await handleOnDisk?.close();
    }
  }

  /** Copies the file into `folder` under `name`; never replaces a file that is already there. */
  async download(handle: number, folder: string, name: string): Promise<Result<string, CameraError>> {
    const file = this.paths.get(handle);
    if (!file) return err(this.missing());
    try {
      await copyFile(file, path.join(folder, name), constants.COPYFILE_EXCL);
      return ok(name);
    } catch (error) {
      return err(this.failure(error, 'Die Datei ließ sich nicht kopieren.'));
    }
  }

  private handleOf(file: string): number {
    const known = this.handles.get(file);
    if (known !== undefined) return known;
    const handle = this.next++;
    this.handles.set(file, handle);
    this.paths.set(handle, file);
    return handle;
  }

  private async embeddedJpeg(handle: number): Promise<Result<Uint8Array, CameraError>> {
    const header = await this.read(handle, 0, RAF_HEADER_BYTES);
    if (!header.ok) return header;
    const embedded = rafPreview(header.value);
    if (!embedded || embedded.length > MAX_EMBEDDED)
      return err(cameraError('MEDIA_NOT_FOUND', 'Die RAW-Datei enthält kein Vorschaubild.'));
    const bytes = new Uint8Array(embedded.length);
    for (let done = 0; done < embedded.length;) {
      const part = await this.read(handle, embedded.offset + done, embedded.length - done);
      if (!part.ok) return part;
      if (part.value.length === 0) break;
      bytes.set(part.value, done);
      done += part.value.length;
    }
    return ok(bytes);
  }

  private gone(): CameraError {
    return cameraError('MEDIA_UNAVAILABLE', 'Die Karte ist nicht mehr da. Wurde sie ausgeworfen?');
  }

  private missing(): CameraError {
    return cameraError('MEDIA_NOT_FOUND', 'Diese Aufnahme ist nicht mehr auf der Karte.');
  }

  /** A card pulled out mid-read stops all reading; a single file gone or unreadable does not. */
  private failure(error: unknown, message: string): CameraError {
    if (!existsSync(path.join(this.root, DCIM))) return this.gone();
    if (code(error) === 'ENOENT') return this.missing();
    return cameraError('MEDIA_NOT_FOUND', message);
  }
}
