import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { nativeImage, type NativeImage } from 'electron';
import { err, ok, recipeFromExif, type ExifTags, type Recipe, type Result } from '@frs/domain';
import {
  cameraError,
  displayFile,
  filesFor,
  groupShots,
  rafPreview,
  withoutBars,
  type CameraError,
  type MediaPort,
  type Shot,
  type ShotFile,
  type ShotFormat,
} from '@frs/application';
import type { EventName, Events, ShotDetails, ShotMetaView, ShotsView, ShotView } from '../shared/api';
import { messages } from '../shared/i18n';
import type { AppChooser } from './open-with';
import type { PhotoReader } from './photos';
import { factsFrom, rotationOf } from './shot-facts';

/*
 * The photos on the card, for the Aufnahmen view. Read-only: nothing on the card is ever changed or deleted.
 *
 * Per shot the app reads only a few hundred kilobytes: the head of the file (EXIF: settings, recipe, orientation)
 * and a thumbnail. The large preview is made when a shot is opened. Both are cached on the Mac under a key built
 * from the shot's name, time and size, so the next visit shows them at once.
 *
 * Orientation: previews keep the camera's EXIF tag and Chromium turns them upright when it draws them. Thumbnails
 * lose their tags on the way, so their pixels are turned here.
 */

export const SHOT_SCHEME = 'furez-shot';
const CACHE_VERSION = 1;
const HEAD_BYTES = 128 * 1024;
const RAF_HEADER_BYTES = 4096;
/** The bridge's largest single read (MediaLimits.maxRead). */
const CHUNK = 8 * 1024 * 1024;
/** A file read whole for its preview; anything larger shows macOS's preview instead. */
const MAX_WHOLE = 160 * 1024 * 1024;
/** A camera's small copy is well below this. Above it, copies are only fetched for a shot someone opens. */
const SMALL_COPY = 4 * 1024 * 1024;
const THUMB_EDGE = 640;
const PREVIEW_EDGE = 2048;
const THUMB_QUALITY = 84;
const PRUNE_AFTER_MS = 90 * 86_400_000;
/** Errors after which reading more shots is pointless: the camera is gone or no longer answers. */
const STOP: ReadonlySet<CameraError['kind']> = new Set([
  'NO_CAMERA',
  'DISCONNECTED',
  'TIMEOUT',
  'SESSION_FAILED',
  'TRANSPORT',
  'BRIDGE_UNAVAILABLE',
  'MEDIA_UNAVAILABLE',
]);
const run = promisify(execFile);

/** What is stored per shot in the cache. */
interface StoredMeta {
  v: number;
  facts: ShotMetaView['facts'];
  look?: ShotMetaView['look'];
  thumb: boolean;
  /** The thumbnail is the camera's own small one without its bars, until a larger picture has been fetched. */
  coarse?: 'cut';
}

/** A failed card request, carried through the steps of one shot. */
class CardFailure extends Error {
  constructor(readonly failure: CameraError) {
    super(failure.message);
  }
}

function must<T>(result: Result<T, CameraError>): T {
  if (!result.ok) throw new CardFailure(result.error);
  return result.value;
}

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

const isJpeg = (bytes: Uint8Array): boolean => bytes[0] === 0xff && bytes[1] === 0xd8;

function extensionOf(name: string): string {
  return path.extname(name).slice(1).toLowerCase() || 'bin';
}

/** "2026-12-12" in local time, the folder a day's copies go to. */
function dayOf(takenAt: string | undefined): string | undefined {
  if (!takenAt) return undefined;
  const date = new Date(takenAt);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface ShotServiceDeps {
  /** Which source this is ("camera", or a card's id): sent along with every shot read in the background. */
  source: string;
  media: MediaPort;
  /** The programs offered for opening; open() takes no other. */
  apps: AppChooser;
  photos: PhotoReader;
  /** Folder for thumbnails, previews and what was read per shot. */
  cacheDir: string;
  /** Copies for other programs go here, one folder per day. */
  copyRoot: string;
  /** The folder for copies of photos without a date. */
  noDate: () => string;
  send: <E extends EventName>(name: E, payload: Events[E]) => void;
  log: (message: string) => void;
  /** Simulator only: the recipe and settings a sample photo stands for, as the real camera would have written. */
  demo?: (index: number, recipes: readonly Recipe[]) => Pick<StoredMeta, 'facts' | 'look'> | undefined;
  /** The source gives its shots in portions and has older ones. */
  older?: () => boolean;
  /** Simulator only: the library, for demo. */
  recipes?: () => Promise<Recipe[]>;
}

export class ShotService {
  private shots = new Map<string, Shot>();
  private order = new Map<string, number>();
  private readonly working = new Map<string, Promise<unknown>>();
  private queue: string[] = [];
  private draining = false;
  /** Learned from the first portrait shot: whether the camera's thumbnails already stand upright. */
  private thumbsUpright: boolean | undefined;
  private pruned = false;
  private copies: { done: number; total: number; handle: number } | undefined;
  private copying: Promise<unknown> | undefined;
  private stopping = false;
  /** The camera's small copies turned out large: fetching one for every shot would take minutes. */
  private slowCopies = false;

  constructor(private readonly deps: ShotServiceDeps) {}

  /** All shots on the card, newest first, with whatever is already known about them. Unknown ones follow. */
  async list(): Promise<Result<ShotsView, CameraError>> {
    const files = await this.deps.media.list();
    if (!files.ok) {
      this.shots = new Map();
      this.queue = [];
      if (files.error.kind === 'NO_CAMERA') return ok({ state: 'noCamera', shots: [] });
      if (files.error.kind === 'MEDIA_UNAVAILABLE')
        return ok({ state: 'unavailable', message: files.error.message, shots: [] });
      return files;
    }
    const shots = groupShots(files.value);
    this.shots = new Map(shots.map((shot) => [shot.id, shot]));
    this.order = new Map(shots.map((shot, index) => [shot.id, index]));
    const coarse: string[] = [];
    const views: ShotView[] = await Promise.all(
      shots.map(async (shot) => {
        const stored = await this.stored(shot);
        if (stored?.coarse) coarse.push(shot.id);
        return {
          id: shot.id,
          base: shot.base,
          ...(shot.takenAt ? { takenAt: shot.takenAt } : {}),
          files: shot.files.map((file) => ({ name: file.name, format: file.format, size: file.size })),
          ...(stored ? { meta: this.view(shot, stored) } : {}),
        };
      }),
    );
    this.read([...views.filter((view) => !view.meta).map((view) => view.id), ...coarse]);
    void this.prune(new Set(shots.map((shot) => this.key(shot))));
    return ok({ state: 'ready', shots: views, ...(this.deps.older?.() ? { older: true } : {}) });
  }

  /** A shot with its large preview, made now if it is not cached yet. */
  async details(id: string): Promise<Result<ShotDetails, CameraError>> {
    const shot = this.shots.get(id);
    if (!shot) return err(cameraError('MEDIA_NOT_FOUND', messages.shots.shotGone));
    try {
      const known = await this.meta(shot);
      const preview = await this.preview(shot);
      const stored = known?.coarse && preview ? await this.sharpen(shot, known) : known;
      return ok({
        id,
        ...(preview ? { preview: this.address('preview', shot) } : {}),
        ...(stored ? { meta: this.view(shot, stored) } : {}),
      });
    } catch (error) {
      if (error instanceof CardFailure) return err(error.failure);
      throw error;
    }
  }

  /**
   * Copies the chosen formats of the shots to the Mac and opens them in a program the AppChooser offered, or in the
   * one macOS picks when none is named. Files already copied (same name, same size) are not copied again.
   */
  async open(
    ids: readonly string[],
    formats: readonly ShotFormat[],
    appPath: string | undefined,
  ): Promise<Result<string[], CameraError>> {
    if (appPath !== undefined && !this.deps.apps.offers(appPath))
      return err(cameraError('INVALID_PARAMS', messages.shots.appNotOffered));
    const copied = await this.copy(ids, formats);
    if (!copied.ok || this.stopping) return copied;
    // Absolute paths only, so none can pass for an option; no shell in between.
    await run('/usr/bin/open', [...(appPath ? ['-a', appPath] : []), ...copied.value], { timeout: 30_000 });
    return copied;
  }

  /** Copies the chosen formats to the Mac (one folder per day) and gives their paths, in the order asked for. */
  async copy(ids: readonly string[], formats: readonly ShotFormat[]): Promise<Result<string[], CameraError>> {
    const jobs = ids.flatMap((id) => {
      const shot = this.shots.get(id);
      return shot ? filesFor(shot, formats).map((file) => ({ shot, file })) : [];
    });
    if (jobs.length === 0) return err(cameraError('MEDIA_NOT_FOUND', messages.shots.shotsGone));
    const work = this.copyAll(jobs);
    this.copying = work;
    try {
      return await work;
    } finally {
      this.copying = undefined;
    }
  }

  private async copyAll(
    jobs: readonly { shot: Shot; file: ShotFile }[],
  ): Promise<Result<string[], CameraError>> {
    const copies: string[] = [];
    this.stopping = false;
    this.deps.send('shots.copy', { done: 0, total: jobs.length });
    for (const [index, { shot, file }] of jobs.entries()) {
      if (this.isStopping()) break;
      const folder = path.join(this.deps.copyRoot, dayOf(shot.takenAt) ?? this.deps.noDate());
      await mkdir(folder, { recursive: true });
      const target = await this.target(folder, file);
      if ('existing' in target) copies.push(target.existing);
      else {
        this.copies = { done: index, total: jobs.length, handle: file.handle };
        const saved = await this.deps.media.download(file.handle, folder, target.name);
        this.copies = undefined;
        if (!saved.ok) return saved;
        copies.push(path.join(folder, saved.value));
      }
      this.deps.send('shots.copy', { done: index + 1, total: jobs.length });
    }
    return ok(copies);
  }

  /** Ends a copy after the file it is at; what is on the Mac by then stays there. */
  stop(): void {
    this.stopping = true;
  }

  private isStopping(): boolean {
    return this.stopping;
  }

  /** How far the file under way has come, where the source tells. */
  progress(handle: number, received: number, size: number): void {
    if (this.copies?.handle !== handle || size <= 0) return;
    const { done, total } = this.copies;
    this.deps.send('shots.copy', { done, total, part: Math.min(received / size, 1) });
  }

  /** Answers a furez-shot://thumb/<key> or furez-shot://preview/<key> request from the cache; 404 otherwise. */
  async serve(url: string): Promise<Response> {
    const parsed = new URL(url);
    const kind = parsed.hostname;
    const key = parsed.pathname.replace(/^\//, '');
    if ((kind !== 'thumb' && kind !== 'preview') || !/^[0-9a-f]{40}$/.test(key))
      return new Response(null, { status: 404 });
    try {
      const bytes = await readFile(path.join(this.deps.cacheDir, key, `${kind}.jpg`));
      return new Response(new Uint8Array(bytes), {
        headers: { 'content-type': 'image/jpeg', 'cache-control': 'max-age=31536000, immutable' },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  }

  // ── Reading shots ─────────────────────────────────────────────────────────

  /** Puts the shots in line to be read, newest first, replacing the line from an earlier listing. */
  private read(ids: string[]): void {
    this.queue = ids;
    if (!this.draining) void this.drain();
  }

  private async drain(): Promise<void> {
    this.draining = true;
    try {
      for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) {
        // Someone waits for the copies; the rest of the pictures can follow.
        await this.copying?.catch(() => undefined);
        const shot = this.shots.get(id);
        if (!shot) continue;
        try {
          const known = await this.stored(shot);
          const stored = known?.coarse ? await this.sharpen(shot, known) : await this.meta(shot);
          if (stored) this.deps.send('shots.meta', { source: this.deps.source, ...this.view(shot, stored) });
          // Every shot has something to show before the first one is fetched larger.
          if (!known && stored?.coarse) this.queue.push(id);
        } catch (error) {
          if (error instanceof CardFailure) {
            if (STOP.has(error.failure.kind)) {
              this.queue = [];
              this.deps.log(`Photos: reading paused (${error.failure.kind})`);
            }
            continue;
          }
          this.deps.log(`Photos: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private key(shot: Shot): string {
    const display = displayFile(shot);
    return createHash('sha1')
      .update(`${CACHE_VERSION}|${shot.id}|${display?.name ?? ''}|${display?.size ?? 0}`)
      .digest('hex');
  }

  private address(kind: 'thumb' | 'preview', shot: Shot): string {
    return `${SHOT_SCHEME}://${kind}/${this.key(shot)}`;
  }

  private view(shot: Shot, stored: StoredMeta): ShotMetaView {
    return {
      id: shot.id,
      facts: stored.facts,
      // Pictures are kept for good under their address: the better one needs its own.
      ...(stored.thumb ? { thumb: this.address('thumb', shot) + (stored.coarse ? '?coarse' : '') } : {}),
      ...(stored.look ? { look: stored.look } : {}),
    };
  }

  private async stored(shot: Shot): Promise<StoredMeta | undefined> {
    try {
      const parsed = JSON.parse(
        await readFile(path.join(this.deps.cacheDir, this.key(shot), 'meta.json'), 'utf8'),
      ) as StoredMeta;
      // Until 29 December 2026 the small ones were kept with their bars, as `true`.
      const hasBars = (parsed.coarse as unknown) === true;
      return parsed.v === CACHE_VERSION && !hasBars ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  /** Runs one job per key at a time; a second caller waits for the first. */
  private once<T>(key: string, job: () => Promise<T>): Promise<T> {
    const running = this.working.get(key) as Promise<T> | undefined;
    if (running) return running;
    const started = job().finally(() => this.working.delete(key));
    this.working.set(key, started);
    return started;
  }

  private meta(shot: Shot): Promise<StoredMeta | undefined> {
    return this.once(`meta:${this.key(shot)}`, async () => (await this.stored(shot)) ?? this.readMeta(shot));
  }

  /** Replaces the camera's tiny thumbnail by one from a larger picture, where that comes quickly. */
  private sharpen(shot: Shot, stored: StoredMeta): Promise<StoredMeta | undefined> {
    return this.once(`thumb:${this.key(shot)}`, async () => {
      if (!this.deps.media.preview) return this.readMeta(shot);
      const folder = path.join(this.deps.cacheDir, this.key(shot));
      const picture = path.join(folder, 'preview.jpg');
      if (!(await exists(picture))) {
        const small = shot.files.some((file) => file.format === 'jpeg' || file.format === 'heif');
        if (!small || this.slowCopies || !(await this.preview(shot))) return stored;
      }
      await run(
        '/usr/bin/sips',
        [
          '-Z',
          String(THUMB_EDGE),
          '-s',
          'formatOptions',
          String(THUMB_QUALITY),
          picture,
          '--out',
          path.join(folder, 'thumb.jpg'),
        ],
        { timeout: 30_000 },
      );
      const sharp: StoredMeta = { ...stored, thumb: true };
      delete sharp.coarse;
      await writeFile(path.join(folder, 'meta.json'), JSON.stringify(sharp));
      return sharp;
    });
  }

  private async readMeta(shot: Shot): Promise<StoredMeta | undefined> {
    const display = displayFile(shot);
    if (!display) return undefined;
    const folder = path.join(this.deps.cacheDir, this.key(shot));
    await mkdir(folder, { recursive: true });
    const temp = await mkdtemp(path.join(os.tmpdir(), 'furez-'));
    try {
      const head = await this.head(shot, temp);
      const tags: ExifTags = head ? await this.deps.photos.tags(head).catch(() => ({})) : {};
      const rotation = rotationOf(tags.Orientation);
      const thumb = await this.thumbnail(display, head, rotation, temp, path.join(folder, 'thumb.jpg'));
      const recipe = recipeFromExif(tags);
      let stored: StoredMeta = {
        v: CACHE_VERSION,
        facts: factsFrom(tags),
        thumb,
        ...(this.deps.media.preview && display.format !== 'movie' ? { coarse: 'cut' as const } : {}),
        ...(recipe
          ? {
              look: {
                settings: recipe.settings,
                advice: recipe.advice,
                ...(recipe.camera ? { camera: recipe.camera } : {}),
              },
            }
          : {}),
      };
      if (this.deps.demo && this.deps.recipes) {
        const demo = this.deps.demo(this.order.get(shot.id) ?? 0, await this.deps.recipes());
        if (demo) stored = { ...stored, ...demo };
      }
      await writeFile(path.join(folder, 'meta.json'), JSON.stringify(stored));
      return stored;
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  /**
   * The start of the file that carries the EXIF, written to a temporary file for exiftool: of the JPEG when the
   * shot has one, else of the JPEG inside the RAF, else of the file itself. Undefined for films.
   */
  private async head(shot: Shot, temp: string): Promise<string | undefined> {
    const { media } = this.deps;
    const jpeg = shot.files.find((file) => file.format === 'jpeg');
    const raw = shot.files.find((file) => file.format === 'raw');
    const other = shot.files.find((file) => file.format === 'heif' || file.format === 'tiff');
    let bytes: Uint8Array | undefined;
    let extension = 'jpg';
    if (jpeg) bytes = must(await media.read(jpeg.handle, 0, Math.min(jpeg.size, HEAD_BYTES)));
    else if (raw) {
      const header = must(await media.read(raw.handle, 0, Math.min(raw.size, RAF_HEADER_BYTES)));
      const embedded = rafPreview(header);
      if (embedded && embedded.offset < raw.size)
        bytes = must(
          await media.read(
            raw.handle,
            embedded.offset,
            Math.min(embedded.length, HEAD_BYTES, raw.size - embedded.offset),
          ),
        );
      else {
        bytes = must(await media.read(raw.handle, 0, Math.min(raw.size, HEAD_BYTES)));
        extension = extensionOf(raw.name);
      }
    } else if (other) {
      bytes = must(await media.read(other.handle, 0, Math.min(other.size, HEAD_BYTES)));
      extension = extensionOf(other.name);
    }
    if (!bytes) return undefined;
    const file = path.join(temp, `kopf.${extension}`);
    await writeFile(file, bytes);
    return file;
  }

  /**
   * A small upright JPEG: the camera's thumbnail through macOS, else the tiny one in the EXIF. A thumbnail that is
   * landscape while the photo is portrait has not been turned yet; one shot like that tells for all of them.
   */
  private async thumbnail(
    display: ShotFile,
    head: string | undefined,
    rotation: 0 | 90 | 180 | 270,
    temp: string,
    out: string,
  ): Promise<boolean> {
    const fromCamera = await this.deps.media.thumbnail(display.handle, THUMB_EDGE);
    if (fromCamera.ok) {
      const whole = nativeImage.createFromBuffer(Buffer.from(fromCamera.value));
      if (!whole.isEmpty()) {
        const image = whole.crop(withoutBars(whole.getSize(), display));
        const { width, height } = image.getSize();
        if (rotation === 90 || rotation === 270) this.thumbsUpright = height > width;
        const turn = rotation === 0 || this.thumbsUpright === true ? 0 : rotation;
        await this.writeUpright(image, turn, temp, out);
        return true;
      }
    } else if (STOP.has(fromCamera.error.kind)) throw new CardFailure(fromCamera.error);
    if (!head) return false;
    const embedded = path.join(temp, 'exif-thumb.jpg');
    try {
      await this.deps.photos.embeddedThumbnail(head, embedded);
    } catch {
      return false;
    }
    const whole = nativeImage.createFromPath(embedded);
    if (whole.isEmpty()) return false;
    const image = whole.crop(withoutBars(whole.getSize(), display));
    await this.writeUpright(image, rotation, temp, out);
    return true;
  }

  private async writeUpright(
    image: NativeImage,
    turn: 0 | 90 | 180 | 270,
    temp: string,
    out: string,
  ): Promise<void> {
    const { width, height } = image.getSize();
    const scaled =
      Math.max(width, height) <= THUMB_EDGE
        ? image
        : width >= height
          ? image.resize({ width: THUMB_EDGE, quality: 'good' })
          : image.resize({ height: THUMB_EDGE, quality: 'good' });
    const jpeg = scaled.toJPEG(THUMB_QUALITY);
    if (turn === 0) {
      await writeFile(out, jpeg);
      return;
    }
    const flat = path.join(temp, 'flat.jpg');
    await writeFile(flat, jpeg);
    await run('/usr/bin/sips', ['-r', String(turn), flat, '--out', out], { timeout: 30_000 });
  }

  /** The large preview, made once per shot. True when there is one. */
  private preview(shot: Shot): Promise<boolean> {
    const file = path.join(this.deps.cacheDir, this.key(shot), 'preview.jpg');
    return this.once(`preview:${this.key(shot)}`, async () => {
      if (await exists(file)) return true;
      await mkdir(path.dirname(file), { recursive: true });
      const temp = await mkdtemp(path.join(os.tmpdir(), 'furez-'));
      try {
        const source = await this.previewSource(shot, temp);
        if (source) {
          await this.shrink(source, file);
          return true;
        }
        const display = displayFile(shot);
        if (!display) return false;
        const fromCamera = await this.deps.media.thumbnail(display.handle, PREVIEW_EDGE);
        if (!fromCamera.ok) return false;
        const image = nativeImage.createFromBuffer(Buffer.from(fromCamera.value));
        if (image.isEmpty()) return false;
        await writeFile(file, image.toJPEG(88));
        return true;
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    });
  }

  /** A full image file for the preview: the JPEG, the JPEG inside the RAF, or a HEIF/TIFF. */
  private async previewSource(shot: Shot, temp: string): Promise<string | undefined> {
    const { media } = this.deps;
    const jpeg = shot.files.find((file) => file.format === 'jpeg');
    const other = shot.files.find((file) => file.format === 'heif' || file.format === 'tiff');
    const raw = shot.files.find((file) => file.format === 'raw');
    const whole = jpeg ?? other;
    if (media.preview && whole) {
      const small = await media.preview(whole.handle);
      if (small.ok) {
        this.slowCopies = small.value.length > SMALL_COPY;
        const file = path.join(temp, `bild.${isJpeg(small.value) ? 'jpg' : extensionOf(whole.name)}`);
        await writeFile(file, small.value);
        return file;
      }
      if (STOP.has(small.error.kind)) throw new CardFailure(small.error);
      this.slowCopies = true;
    }
    if (whole && whole.size <= MAX_WHOLE) {
      const file = path.join(temp, `bild.${extensionOf(whole.name)}`);
      await writeFile(file, await this.readRange(whole.handle, 0, whole.size));
      return file;
    }
    if (raw) {
      const header = must(await media.read(raw.handle, 0, Math.min(raw.size, RAF_HEADER_BYTES)));
      const embedded = rafPreview(header);
      if (embedded && embedded.length <= MAX_WHOLE && embedded.offset + embedded.length <= raw.size) {
        const file = path.join(temp, 'bild.jpg');
        await writeFile(file, await this.readRange(raw.handle, embedded.offset, embedded.length));
        return file;
      }
    }
    return undefined;
  }

  private async readRange(handle: number, offset: number, length: number): Promise<Uint8Array> {
    const bytes = new Uint8Array(length);
    for (let done = 0; done < length;) {
      const part = must(await this.deps.media.read(handle, offset + done, Math.min(CHUNK, length - done)));
      if (part.length === 0) break;
      bytes.set(part, done);
      done += part.length;
    }
    return bytes;
  }

  /** At most PREVIEW_EDGE on the long side, never enlarged; the EXIF (and so the orientation) stays. */
  private async shrink(source: string, out: string): Promise<void> {
    const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', source], {
      timeout: 30_000,
    });
    const size = (name: string): number => Number(new RegExp(`${name}: (\\d+)`).exec(stdout)?.[1] ?? 0);
    const large = Math.max(size('pixelWidth'), size('pixelHeight')) > PREVIEW_EDGE;
    if (!large && extensionOf(source) === 'jpg') {
      await copyFile(source, out);
      return;
    }
    await run(
      '/usr/bin/sips',
      [
        ...(large ? ['-Z', String(PREVIEW_EDGE)] : []),
        '-s',
        'format',
        'jpeg',
        '-s',
        'formatOptions',
        '88',
        source,
        '--out',
        out,
      ],
      { timeout: 60_000 },
    );
  }

  /** Where a copy goes: the file's own name, or "NAME (2).EXT" when another file has it; reuses a finished copy. */
  private async target(folder: string, file: ShotFile): Promise<{ name: string } | { existing: string }> {
    const extension = path.extname(file.name);
    const base = path.basename(file.name, extension);
    for (let number = 1; number < 1000; number++) {
      const name = number === 1 ? file.name : `${base} (${number})${extension}`;
      const candidate = path.join(folder, name);
      const info = await stat(candidate).catch(() => undefined);
      if (!info) return { name };
      if (info.size === file.size) return { existing: candidate };
    }
    return { name: `${base} (${Date.now()})${extension}` };
  }

  /** Once per run: drops cached shots that are no longer on the card and were read over three months ago. */
  private async prune(onCard: ReadonlySet<string>): Promise<void> {
    if (this.pruned) return;
    this.pruned = true;
    const now = Date.now();
    const entries = await readdir(this.deps.cacheDir).catch(() => []);
    for (const entry of entries) {
      if (!/^[0-9a-f]{40}$/.test(entry) || onCard.has(entry)) continue;
      const folder = path.join(this.deps.cacheDir, entry);
      const info = await stat(path.join(folder, 'meta.json')).catch(() => undefined);
      if (!info || now - info.mtimeMs > PRUNE_AFTER_MS) await rm(folder, { recursive: true, force: true });
    }
  }
}
