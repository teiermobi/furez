import { groupShots, type CameraFile } from '@frs/application';
import { describe, expect, it } from 'vitest';
import { de } from '../i18n/de';
import { en } from '../i18n/en';
import {
  dayText,
  endsTheWay,
  formatsText,
  hasBoth,
  LatestFirst,
  linesOf,
  partOf,
  photosPage,
  sizeText,
  wholeShots,
  type PhotosInput,
} from './photos';

let handle = 100;
const file = (name: string, created: string): CameraFile => ({
  handle: (handle -= 1),
  name,
  size: 1000,
  created,
  raw: name.endsWith('.RAF'),
});
const AT = (day: number, hour = 12): string => new Date(2026, 11, day, hour).toISOString();

describe('the page with the photos', () => {
  const open: PhotosInput = { stage: 'open', shots: [], total: undefined, read: 0, reading: false };

  it('shows the way until there is a picture', () => {
    expect(photosPage({ ...open, stage: 'closed' })).toBe('closed');
    expect(photosPage({ ...open, stage: 'network' })).toBe('way');
    expect(photosPage({ ...open, stage: 'permit' })).toBe('way');
    expect(photosPage({ ...open, stage: 'confirm' })).toBe('confirm');
    expect(photosPage({ ...open, stage: 'away' })).toBe('away');
    expect(photosPage(open)).toBe('way');
    expect(photosPage({ ...open, total: 9, reading: true })).toBe('way');
    expect(
      photosPage({ ...open, total: 9, read: 48, shots: groupShots([file('DSCF0001.JPG', AT(1))]) }),
    ).toBe('grid');
  });

  it('keeps the pictures whatever happens to the connection', () => {
    const shots = groupShots([file('DSCF0001.JPG', AT(1))]);
    for (const stage of ['resting', 'again', 'away', 'confirm', 'permit', 'open'] as const) {
      expect(photosPage({ ...open, stage, total: 9, read: 6, shots })).toBe('grid');
    }
    expect(photosPage({ ...open, stage: 'again', total: 9 })).toBe('way');
    expect(photosPage({ ...open, stage: 'again', total: 9, reading: true })).toBe('way');
    expect(photosPage({ ...open, stage: 'closed', shots })).toBe('closed');
  });

  it('knows a lost connection from a file that cannot be had', () => {
    expect(endsTheWay('DISCONNECTED', 'open')).toBe(true);
    expect(endsTheWay('NO_CAMERA', 'again')).toBe(true);
    expect(endsTheWay('CAMERA_BUSY', 'again')).toBe(true);
    expect(endsTheWay('CAMERA_BUSY', 'open')).toBe(false);
    expect(endsTheWay('MEDIA_NOT_FOUND', 'open')).toBe(false);
    expect(endsTheWay('TRANSFER_FAILED', 'open')).toBe(false);
  });

  it('calls a card empty only after all of it was read', () => {
    expect(photosPage({ ...open, total: 0 })).toBe('none');
    expect(photosPage({ ...open, total: 90, read: 48 })).toBe('way');
    expect(photosPage({ ...open, total: 90, read: 96 })).toBe('none');
  });
});

describe('the pictures of a card', () => {
  it('takes what was asked for, and always something of every picture', () => {
    const shots = groupShots([
      file('DSCF0003.RAF', AT(29)),
      file('DSCF0003.JPG', AT(29)),
      file('DSCF0002.RAF', AT(28)),
      file('DSCF0001.MOV', AT(27)),
    ]);
    const names = (part: 'finished' | 'raw' | 'both') =>
      shots.flatMap((shot) => partOf(shot, part)).map(({ name }) => name);
    expect(names('finished')).toEqual(['DSCF0003.JPG', 'DSCF0002.RAF', 'DSCF0001.MOV']);
    expect(names('raw')).toEqual(['DSCF0003.RAF', 'DSCF0002.RAF', 'DSCF0001.MOV']);
    // Photos on the phone makes one entry of both; the picture has to come first there.
    expect(names('both')).toEqual(['DSCF0003.JPG', 'DSCF0003.RAF', 'DSCF0002.RAF', 'DSCF0001.MOV']);
    expect(hasBoth(shots)).toBe(true);
    expect(hasBoth(shots.slice(1))).toBe(false);
    expect(formatsText(shots.slice(0, 1))).toBe('JPEG + RAW');
    expect(formatsText(shots.slice(0, 1), 'finished')).toBe('JPEG');
  });

  it('waits with a picture whose RAW file may come with the next page', () => {
    const files = [
      file('DSCF0003.JPG', AT(29)),
      file('DSCF0003.RAF', AT(29)),
      file('DSCF0002.JPG', AT(29, 11)),
      file('DSCF0002.RAF', AT(29, 11)),
    ];
    const bases = (count: number, more: boolean) =>
      wholeShots(files.slice(0, count), more).map((shot) => `${shot.base} ${String(shot.files.length)}`);
    expect(bases(3, true)).toEqual(['DSCF0003 2']);
    expect(bases(3, false)).toEqual(['DSCF0003 2', 'DSCF0002 1']);
    expect(bases(4, true)).toEqual(['DSCF0003 2']);
    expect(bases(4, false)).toEqual(['DSCF0003 2', 'DSCF0002 2']);
    // Better half a picture than none.
    expect(bases(1, true)).toEqual(['DSCF0003 1']);
    expect(wholeShots([], true)).toEqual([]);
  });

  it('puts every day under its name and starts it on a new line', () => {
    const shots = groupShots(
      [29, 29, 29, 29, 28, 28].map((day, index) => file(`DSCF${String(9000 - index)}.JPG`, AT(day))),
    );
    const lines = linesOf(shots, 3);
    expect(lines.map((line) => ('day' in line ? line.day : line.shots.length))).toEqual([
      '2026-12-29',
      3,
      1,
      '2026-12-28',
      2,
    ]);
    expect(lines.flatMap((line) => ('day' in line ? [] : [line.from]))).toEqual([0, 3, 4]);
    expect(new Set(lines.map(({ key }) => key)).size).toBe(lines.length);
  });

  it('names days as people do', () => {
    const now = new Date(2026, 11, 29, 9);
    expect(dayText('2026-12-29', now, de)).toBe('Heute');
    expect(dayText('2026-12-28', now, en)).toBe('Yesterday');
    expect(dayText('2026-12-24', now, de)).toBe('24. Dezember');
    expect(dayText('2025-12-24', now, en)).toBe('24 December 2025');
    expect(dayText('', now, de)).toBe(de.photos.noDate);
    expect(sizeText(8_400_000, de)).toBe('8,4 MB');
    expect(sizeText(48_400_000, en)).toBe('48 MB');
    expect(sizeText(1_250_000_000, de)).toBe('1,3 GB');
  });
});

describe('small pictures', () => {
  const later = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('come in the order they are seen, and what is gone is not fetched', async () => {
    const fetched: number[] = [];
    const open: (() => void)[] = [];
    const queue = new LatestFirst<string>((key) => {
      fetched.push(key);
      return new Promise((resolve) => {
        open.push(() => {
          resolve(String(key));
        });
      });
    }, 1);
    const got: (string | undefined)[] = [];
    const want = (key: number) => queue.want(key, (value) => got.push(value));
    // The first page, from the top.
    [1, 2, 3].forEach(want);
    await later();
    // Somebody has turned on: these come first now, and 5 is already out of sight.
    const [, five] = [4, 5, 6].map(want);
    await later();
    five?.();
    for (let index = 0; index < 5; index += 1) {
      open[index]?.();
      await later();
    }
    expect(fetched).toEqual([1, 4, 6, 2, 3]);
    expect(got).toEqual(['1', '4', '6', '2', '3']);
  });

  it('rest while files are fetched, and none is forgotten', async () => {
    const fetched: number[] = [];
    const queue = new LatestFirst<string>((key) => {
      fetched.push(key);
      return Promise.resolve('there');
    });
    const got: (string | undefined)[] = [];
    queue.hold();
    queue.want(1, (value) => got.push(value));
    queue.want(2, (value) => got.push(value));
    await later();
    expect(fetched).toEqual([]);
    queue.release();
    await later();
    expect(fetched).toEqual([1, 2]);
    expect(got).toEqual(['there', 'there']);
  });

  it('go on after one that cannot be had', async () => {
    const queue = new LatestFirst<string>((key) =>
      key === 1 ? Promise.reject(new Error('gone')) : Promise.resolve('there'),
    );
    const got: (string | undefined)[] = [];
    queue.want(1, (value) => got.push(value));
    queue.want(2, (value) => got.push(value));
    await later();
    expect(got.toSorted()).toEqual(['there', undefined]);
  });
});
