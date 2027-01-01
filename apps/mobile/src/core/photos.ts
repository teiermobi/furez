import {
  filesFor,
  groupShots,
  SHOT_FORMATS,
  type CameraFile,
  type Shot,
  type ShotFile,
  type ShotFormat,
} from '@frs/application';
import type { PhotoStage } from '../camera/photo-source';
import type { Strings } from '../i18n/strings';

/** What the page with the photos shows. */
export type PhotosPage = 'closed' | 'way' | 'away' | 'confirm' | 'grid' | 'none';

export interface PhotosInput {
  stage: PhotoStage;
  shots: readonly Shot[];
  total: number | undefined;
  read: number;
  reading: boolean;
}

export function photosPage({ stage, shots, total, read, reading }: PhotosInput): PhotosPage {
  if (stage === 'closed') return stage;
  // Whatever happens to the connection: what somebody has before their eyes stays.
  if (shots.length > 0) return 'grid';
  // Something is to be done at the camera.
  if (stage === 'confirm' || stage === 'away') return stage;
  // Only what is read to the end can be empty.
  return total !== undefined && read >= total && !reading ? 'none' : 'way';
}

/** The files of a page may end between a picture and its RAW file. The last picture waits for the page after it. */
export function wholeShots(files: readonly CameraFile[], more: boolean): Shot[] {
  const base = (file: CameraFile | undefined): string | undefined => file?.name.replace(/\.[^.]+$/, '');
  const last = base(files[files.length - 1]);
  let end = files.length;
  while (more && end > 0 && base(files[end - 1]) === last) end -= 1;
  return groupShots(end > 0 ? files.slice(0, end) : files);
}

const OF_ONE_FILE = [
  'PTP_ERROR',
  'MEDIA_NOT_FOUND',
  'TRANSFER_FAILED',
  'INVALID_PARAMS',
  'TRANSPORT',
  'INTERNAL',
];

/** Whether a failure is about the way to the camera, and not about the one file somebody asked for. */
export const endsTheWay = (kind: string, stage: PhotoStage): boolean =>
  !OF_ONE_FILE.includes(kind) && !(kind === 'CAMERA_BUSY' && stage === 'open');

/** What to fetch of pictures that exist as RAW and as a finished one. */
export type Part = 'finished' | 'raw' | 'both';

const FORMATS: Readonly<Record<Part, readonly ShotFormat[]>> = {
  finished: SHOT_FORMATS.filter((format) => format !== 'raw'),
  raw: ['raw'],
  both: SHOT_FORMATS,
};

/** Always something of every picture, the finished file before its RAW file. */
export const partOf = (shot: Shot, part: Part): ShotFile[] =>
  [...filesFor(shot, FORMATS[part])].sort((a, b) => Number(a.format === 'raw') - Number(b.format === 'raw'));

export const hasBoth = (shots: readonly Shot[]): boolean =>
  shots.some(({ files }) => files.length > 1 && files.some((file) => file.format === 'raw'));

export const isMovie = (shot: Shot): boolean => shot.files.some((file) => file.format === 'movie');

const FORMAT_NAMES: Readonly<Record<ShotFormat, string>> = {
  jpeg: 'JPEG',
  heif: 'HEIF',
  tiff: 'TIFF',
  movie: 'MOV',
  raw: 'RAW',
};

/** "JPEG + RAW" */
export function formatsText(shots: readonly Shot[], part: Part = 'both'): string {
  const there = new Set(shots.flatMap((shot) => partOf(shot, part)).map(({ format }) => format));
  return [...SHOT_FORMATS]
    .reverse()
    .filter((format) => there.has(format))
    .map((format) => FORMAT_NAMES[format])
    .join(' + ');
}

export const sizeOf = (files: readonly ShotFile[]): number => files.reduce((sum, { size }) => sum + size, 0);

/** "8 MB", "1,2 GB" */
export function sizeText(bytes: number, t: Strings): string {
  const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, 'GB'] : [bytes / 1e6, 'MB'];
  const digits = unit === 'GB' || value < 10 ? 1 : 0;
  return `${value.toLocaleString(t.locale, { maximumFractionDigits: digits })} ${unit}`;
}

/** The day on the clock of the camera, which is the one of the phone to within a time zone. */
function dayOf(taken: string | undefined): string {
  if (taken === undefined) return '';
  const date = new Date(taken);
  return Number.isNaN(date.getTime())
    ? ''
    : [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');
}

/** "Heute", "Gestern", "24. Dezember", and the year once it is another one. */
export function dayText(day: string, now: Date, t: Strings): string {
  if (day === '') return t.photos.noDate;
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const that = new Date(year, month - 1, date);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const ago = Math.round((today.getTime() - that.getTime()) / 86_400_000);
  if (ago === 0) return t.photos.today;
  if (ago === 1) return t.photos.yesterday;
  return that.toLocaleDateString(t.locale, {
    day: 'numeric',
    month: 'long',
    ...(year === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

export type Line = { key: string; day: string } | { key: string; shots: readonly Shot[]; from: number };

/** The grid line by line: the name of a day, then its pictures. `from` counts the pictures before the line. */
export function linesOf(shots: readonly Shot[], columns: number): Line[] {
  const lines: Line[] = [];
  let day: string | undefined;
  let line: Shot[] = [];
  let from = 0;
  const finish = (): void => {
    const [first] = line;
    if (first) lines.push({ key: first.id, shots: line, from });
    from += line.length;
    line = [];
  };
  for (const shot of shots) {
    const own = dayOf(shot.takenAt);
    if (own !== day) {
      finish();
      day = own;
      lines.push({ key: `day ${own} ${shot.id}`, day: own });
    }
    line.push(shot);
    if (line.length === columns) finish();
  }
  finish();
  return lines;
}

interface Wish<T> {
  key: number;
  /** Wishes of the same moment belong together: a page that comes into sight is filled from the top. */
  moment: number;
  done: (value: T | undefined) => void;
}

/**
 * Small pictures come one after the other, the latest wish first: what just came into sight is what somebody looks at.
 * What has left the screen again before its turn is not fetched.
 */
export class LatestFirst<T> {
  private waiting: Wish<T>[] = [];
  private working = 0;
  private moment = 0;
  private called = false;
  private held = false;

  constructor(
    private readonly fetch: (key: number) => Promise<T | undefined>,
    private readonly atOnce = 2,
  ) {}

  /** Calls `done` once it is there, or with nothing if it cannot be had. Returns the way to take the wish back. */
  want(key: number, done: (value: T | undefined) => void): () => void {
    const wish = { key, moment: this.moment, done };
    this.waiting.push(wish);
    if (!this.called) {
      this.called = true;
      queueMicrotask(() => {
        this.called = false;
        this.moment += 1;
        this.next();
      });
    }
    return () => {
      this.waiting = this.waiting.filter((other) => other !== wish);
    };
  }

  /** Nothing new is fetched until `release`. Wishes stay. */
  hold(): void {
    this.held = true;
  }

  release(): void {
    this.held = false;
    this.next();
  }

  private next(): void {
    while (!this.held && this.working < this.atOnce && this.waiting.length > 0) {
      const latest = Math.max(...this.waiting.map(({ moment }) => moment));
      const at = this.waiting.findIndex(({ moment }) => moment === latest);
      const [wish] = this.waiting.splice(at, 1);
      if (!wish) return;
      this.working += 1;
      void this.fetch(wish.key)
        .catch(() => undefined)
        .then((value) => {
          this.working -= 1;
          wish.done(value);
          this.next();
        });
    }
  }
}
