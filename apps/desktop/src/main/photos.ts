import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { nativeImage, type NativeImage } from 'electron';
import { ExifTool } from 'exiftool-vendored';
import { combineLooks, measureLook, recipeFromExif, recipeFromLook, type ExifTags } from '@frs/domain';
import type { LookResult, PhotoInfo } from '../shared/api';
import { messages } from '../shared/i18n';

/**
 * Photos in, facts out: the recipe a Fujifilm photo carries in its MakerNotes (exiftool), and tone and colour
 * measurements for every other image (local, nothing leaves the Mac).
 */

const ANALYSIS_EDGE = 256;
const THUMBNAIL_HEIGHT = 360;
const THUMBNAIL_QUALITY = 82;
const CLAUDE_EDGE = 1568;
const CLAUDE_QUALITY = 85;
const HISTOGRAM_BINS = 64;
const RAW_EXTENSIONS = new Set(['.raf', '.dng']);
/** What Electron decodes by itself; everything else (HEIC from an iPhone, TIFF, WebP) goes through macOS first. */
const NATIVE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png']);
const run = promisify(execFile);
export const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'tif', 'tiff', 'raf', 'dng'];

export class PhotoReader {
  private exiftool: ExifTool | undefined;

  constructor(private readonly exiftoolPath: string | undefined) {}

  async tags(file: string): Promise<ExifTags> {
    this.exiftool ??= new ExifTool(this.exiftoolPath ? { exiftoolPath: this.exiftoolPath } : {});
    return (await this.exiftool.read(file)) as unknown as ExifTags;
  }

  /** The small thumbnail a JPEG carries in its EXIF (IFD1), written to `out`. Rejects when there is none. */
  async embeddedThumbnail(file: string, out: string): Promise<void> {
    this.exiftool ??= new ExifTool(this.exiftoolPath ? { exiftoolPath: this.exiftoolPath } : {});
    await this.exiftool.extractThumbnail(file, out, { ignoreMinorErrors: true, forceWrite: true });
  }

  async close(): Promise<void> {
    await this.exiftool?.end();
  }

  /** The image itself; for RAW files the JPEG the camera embedded; other formats converted by macOS. */
  async image(file: string): Promise<NativeImage> {
    const extension = path.extname(file).toLowerCase();
    if (NATIVE_EXTENSIONS.has(extension)) {
      const image = nativeImage.createFromPath(file);
      if (!image.isEmpty()) return image;
    }
    const folder = await mkdtemp(path.join(os.tmpdir(), 'frs-'));
    try {
      const preview = path.join(folder, 'preview.jpg');
      if (RAW_EXTENSIONS.has(extension)) {
        this.exiftool ??= new ExifTool(this.exiftoolPath ? { exiftoolPath: this.exiftoolPath } : {});
        await this.exiftool.extractJpgFromRaw(file, preview);
      } else {
        // sips ships with macOS and reads what Photos reads. Arguments go straight to the process, no shell.
        await run(
          '/usr/bin/sips',
          ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', file, '--out', preview],
          {
            timeout: 30_000,
          },
        );
      }
      return nativeImage.createFromPath(preview);
    } catch {
      return nativeImage.createEmpty();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  async analyze(files: readonly string[]): Promise<LookResult> {
    const photos: PhotoInfo[] = [];
    const unreadable: string[] = [];
    for (const file of files) {
      const image = await this.image(file);
      if (image.isEmpty()) {
        unreadable.push(path.basename(file));
        continue;
      }
      const { width, height } = image.getSize();
      const small = resizeLongEdge(image, ANALYSIS_EDGE);
      const size = small.getSize();
      const pixels = rgba(small);
      const stats = measureLook(pixels, size.width, size.height);
      const tags = await this.tags(file).catch(() => ({}));
      const fromExif = recipeFromExif(tags);
      const photo: PhotoInfo = {
        path: file,
        name: path.basename(file),
        thumbnail: `data:image/jpeg;base64,${image.resize({ height: THUMBNAIL_HEIGHT, quality: 'good' }).toJPEG(THUMBNAIL_QUALITY).toString('base64')}`,
        width,
        height,
        stats,
        histogram: histogram(pixels),
      };
      if (fromExif) {
        photo.exifRecipe = { settings: fromExif.settings, advice: fromExif.advice, issues: fromExif.issues };
        if (fromExif.camera) photo.exifRecipe.camera = fromExif.camera;
      }
      photos.push(photo);
    }
    const exact = photos.find((photo) => photo.exifRecipe);
    if (exact?.exifRecipe) {
      return {
        photos,
        unreadable,
        suggestion: {
          name: exact.name.replace(/\.[^.]+$/, ''),
          settings: exact.exifRecipe.settings,
          advice: exact.exifRecipe.advice,
          reasons: [
            exact.exifRecipe.camera
              ? messages.look.exact(exact.name, exact.exifRecipe.camera)
              : messages.look.exactUnknown(exact.name),
          ],
          source: 'exif',
        },
      };
    }
    const combined = combineLooks(photos.flatMap((photo) => (photo.stats ? [photo.stats] : [])));
    if (!combined) return { photos, unreadable };
    const look = recipeFromLook(combined);
    return { photos, unreadable, suggestion: { ...look, source: 'look' } };
  }

  /** JPEG, long edge at most 1568 px: what the vision model reads best. */
  async forClaude(file: string): Promise<{ mediaType: 'image/jpeg'; data: string }> {
    const image = await this.image(file);
    if (image.isEmpty()) throw new Error(messages.app.notOpened(path.basename(file)));
    const resized = resizeLongEdge(image, CLAUDE_EDGE);
    return { mediaType: 'image/jpeg', data: resized.toJPEG(CLAUDE_QUALITY).toString('base64') };
  }
}

function resizeLongEdge(image: NativeImage, edge: number): NativeImage {
  const { width, height } = image.getSize();
  if (Math.max(width, height) <= edge) return image;
  return width >= height
    ? image.resize({ width: edge, quality: 'good' })
    : image.resize({ height: edge, quality: 'good' });
}

/** NativeImage bitmaps are BGRA on macOS; the domain wants RGBA. */
function rgba(image: NativeImage): Uint8ClampedArray {
  const bitmap = image.toBitmap();
  const pixels = new Uint8ClampedArray(bitmap.length);
  for (let index = 0; index < bitmap.length; index += 4) {
    pixels[index] = bitmap[index + 2] ?? 0;
    pixels[index + 1] = bitmap[index + 1] ?? 0;
    pixels[index + 2] = bitmap[index] ?? 0;
    pixels[index + 3] = bitmap[index + 3] ?? 0;
  }
  return pixels;
}

function histogram(pixels: Uint8ClampedArray): number[] {
  const bins = new Array<number>(HISTOGRAM_BINS).fill(0);
  for (let index = 0; index < pixels.length; index += 4) {
    const luma =
      0.2126 * (pixels[index] ?? 0) + 0.7152 * (pixels[index + 1] ?? 0) + 0.0722 * (pixels[index + 2] ?? 0);
    const bin = Math.min(HISTOGRAM_BINS - 1, Math.floor((luma / 256) * HISTOGRAM_BINS));
    bins[bin] = (bins[bin] ?? 0) + 1;
  }
  const peak = Math.max(...bins, 1);
  return bins.map((count) => count / peak);
}
