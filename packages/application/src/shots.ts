import { diffSettings, type Recipe, type RecipeSettings } from '@frs/domain';
import type { CameraFile } from './ports';

/*
 * The card as shots: the RAW and the JPEG of one release belong together, newest first. Pure functions; reading
 * the card and the files is the desktop app's job.
 */

export type ShotFormat = 'raw' | 'jpeg' | 'heif' | 'tiff' | 'movie';

/** Order within a shot, and in every list of formats. */
export const SHOT_FORMATS: readonly ShotFormat[] = ['raw', 'jpeg', 'heif', 'tiff', 'movie'];

const EXTENSIONS: Readonly<Record<string, ShotFormat>> = {
  raf: 'raw',
  dng: 'raw',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  hif: 'heif',
  heif: 'heif',
  heic: 'heif',
  tif: 'tiff',
  tiff: 'tiff',
  mov: 'movie',
  mp4: 'movie',
};

/** What a file is, by its extension; files the app does not show (sidecars, unknown types) give undefined. */
export function formatOf(name: string, raw = false): ShotFormat | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return (extension ? EXTENSIONS[extension] : undefined) ?? (raw ? 'raw' : undefined);
}

export interface ShotFile {
  handle: number;
  name: string;
  format: ShotFormat;
  size: number;
  /** In pixels, where the source tells. */
  width?: number;
  height?: number;
}

export interface Shot {
  /** Stable across sessions and cables: built from the name and the time, not from handles. */
  id: string;
  /** "DSCF1234" */
  base: string;
  takenAt?: string;
  /** In SHOT_FORMATS order. */
  files: ShotFile[];
}

/** Files of one release are written within this many seconds of each other. */
const SAME_SHOT_MS = 5_000;

const baseOf = (name: string): string => name.replace(/\.[^.]+$/, '');
const timeOf = (file: CameraFile): number => (file.created ? Date.parse(file.created) : Number.NaN);

/**
 * Groups files into shots, newest first. Two files are one shot when they share the base name and were written
 * within a few seconds; names repeat after DSCF9999 or on another card folder, so the name alone is not enough.
 */
export function groupShots(files: readonly CameraFile[]): Shot[] {
  const byBase = new Map<string, CameraFile[]>();
  for (const file of files) {
    if (!formatOf(file.name, file.raw)) continue;
    const base = baseOf(file.name);
    byBase.set(base, [...(byBase.get(base) ?? []), file]);
  }
  const shots: Shot[] = [];
  for (const [base, group] of byBase) {
    const sorted = [...group].sort((a, b) => (timeOf(a) || 0) - (timeOf(b) || 0));
    let current: CameraFile[] = [];
    const flush = (): void => {
      if (current.length > 0) shots.push(shotOf(base, current));
      current = [];
    };
    for (const file of sorted) {
      const first = current[0];
      const apart =
        first !== undefined && Math.abs((timeOf(file) || 0) - (timeOf(first) || 0)) > SAME_SHOT_MS;
      const twice = current.some(
        (other) => formatOf(other.name, other.raw) === formatOf(file.name, file.raw),
      );
      if (apart || twice) flush();
      current.push(file);
    }
    flush();
  }
  return shots.sort(
    (a, b) => (b.takenAt ?? '').localeCompare(a.takenAt ?? '') || b.base.localeCompare(a.base),
  );
}

function shotOf(base: string, files: readonly CameraFile[]): Shot {
  const ordered = files
    .map((file) => ({
      handle: file.handle,
      name: file.name,
      format: formatOf(file.name, file.raw) ?? 'raw',
      size: file.size,
      ...(file.width && file.height ? { width: file.width, height: file.height } : {}),
    }))
    .sort((a, b) => SHOT_FORMATS.indexOf(a.format) - SHOT_FORMATS.indexOf(b.format));
  const takenAt = files.map((file) => file.created).find((created): created is string => Boolean(created));
  return {
    id: `${base}@${takenAt ?? files[0]?.handle ?? 0}`,
    base,
    files: ordered,
    ...(takenAt ? { takenAt } : {}),
  };
}

/** The file that best shows the shot: the JPEG (its own preview), else the RAW (embedded one), else the rest. */
export function displayFile(shot: Shot): ShotFile | undefined {
  const order: ShotFormat[] = ['jpeg', 'raw', 'heif', 'tiff', 'movie'];
  for (const format of order) {
    const file = shot.files.find((entry) => entry.format === format);
    if (file) return file;
  }
  return undefined;
}

/** Bars narrower than this part of the picture are rounding. */
const ROUNDING = 0.02;

/**
 * Where the picture lies in a thumbnail. The camera's own ones are always 4:3, with black bars around any other shape.
 * Only the long and the short side are compared: a portrait one may stand upright already or not.
 */
export function withoutBars(
  thumbnail: { width: number; height: number },
  picture: { width?: number; height?: number },
): { x: number; y: number; width: number; height: number } {
  const { width, height } = thumbnail;
  const all = { x: 0, y: 0, width, height };
  if (!picture.width || !picture.height || !width || !height) return all;
  const shape = Math.max(picture.width, picture.height) / Math.min(picture.width, picture.height);
  const isWide = width >= height;
  const [long, short] = isWide ? [width, height] : [height, width];
  const [inLong, inShort] =
    long / short > shape ? [Math.round(short * shape), short] : [long, Math.round(long / shape)];
  if ((long - inLong) / long < ROUNDING && (short - inShort) / short < ROUNDING) return all;
  const [w, h] = isWide ? [inLong, inShort] : [inShort, inLong];
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h };
}

/** The files of a shot in the formats asked for; a shot without any of them gives its display file instead. */
export function filesFor(shot: Shot, formats: readonly ShotFormat[]): ShotFile[] {
  const chosen = shot.files.filter((file) => formats.includes(file.format));
  if (chosen.length > 0) return chosen;
  const fallback = displayFile(shot);
  return fallback ? [fallback] : [];
}

/** Where a Fujifilm RAF keeps its embedded JPEG: offset and length, big-endian at 84 and 88 (dcraw parse_fuji). */
export function rafPreview(header: Uint8Array): { offset: number; length: number } | undefined {
  const magic = 'FUJIFILMCCD-RAW';
  if (header.length < 92) return undefined;
  for (let index = 0; index < magic.length; index++) {
    if (header[index] !== magic.charCodeAt(index)) return undefined;
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const offset = view.getUint32(84, false);
  const length = view.getUint32(88, false);
  if (offset < 92 || length < 4) return undefined;
  return { offset, length };
}

export interface RecipeMatch {
  recipe: Recipe;
  /** Settings that differ; 0 is the very recipe. */
  differences: number;
}

/** At most this many differences still count as "close to" a recipe. */
export const CLOSE_RECIPE = 2;

/** The library recipe the photo was taken with, or the closest one within a couple of settings. */
export function matchRecipe(settings: RecipeSettings, recipes: readonly Recipe[]): RecipeMatch | undefined {
  let best: RecipeMatch | undefined;
  for (const recipe of recipes) {
    const differences = diffSettings(recipe.settings, settings).length;
    if (!best || differences < best.differences) best = { recipe, differences };
    if (differences === 0) break;
  }
  return best && best.differences <= CLOSE_RECIPE ? best : undefined;
}
