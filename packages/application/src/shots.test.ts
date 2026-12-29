import { describe, expect, it } from 'vitest';
import { createRecipe, DEFAULT_SETTINGS, normalizeSettings, type RecipeSettings } from '@frs/domain';
import type { CameraFile } from './ports';
import { displayFile, filesFor, formatOf, groupShots, matchRecipe, rafPreview, withoutBars } from './shots';

const file = (handle: number, name: string, created: string | undefined, raw = false): CameraFile => ({
  handle,
  name,
  size: 1000 + handle,
  raw,
  ...(created ? { created } : {}),
});

describe('formatOf', () => {
  it('knows the X-E5 file types and skips the rest', () => {
    expect(formatOf('DSCF0001.RAF')).toBe('raw');
    expect(formatOf('DSCF0001.JPG')).toBe('jpeg');
    expect(formatOf('DSCF0001.HIF')).toBe('heif');
    expect(formatOf('DSCF0001.MOV')).toBe('movie');
    expect(formatOf('DSCF0001.XMP')).toBeUndefined();
    expect(formatOf('IMG', true)).toBe('raw');
  });
});

describe('groupShots', () => {
  it('pairs RAW and JPEG of one release, newest first', () => {
    const shots = groupShots([
      file(1, 'DSCF0001.RAF', '2026-12-10T09:00:00Z', true),
      file(2, 'DSCF0001.JPG', '2026-12-10T09:00:01Z'),
      file(3, 'DSCF0002.JPG', '2026-12-11T10:00:00Z'),
      file(4, 'DSCF0002.XMP', '2026-12-11T10:00:00Z'),
    ]);
    expect(shots.map((shot) => shot.base)).toEqual(['DSCF0002', 'DSCF0001']);
    expect(shots[1]?.files.map((entry) => entry.format)).toEqual(['raw', 'jpeg']);
    expect(shots[0]?.files).toHaveLength(1);
  });

  it('keeps apart files that only share a name', () => {
    // After DSCF9999 the camera starts again in a new folder: same name, another day.
    const shots = groupShots([
      file(1, 'DSCF0005.JPG', '2026-11-01T09:00:00Z'),
      file(2, 'DSCF0005.JPG', '2026-12-01T09:00:00Z'),
    ]);
    expect(shots).toHaveLength(2);
    expect(new Set(shots.map((shot) => shot.id)).size).toBe(2);
  });

  it('gives the same id to the same shot whatever its handles', () => {
    const before = groupShots([file(1, 'DSCF0001.JPG', '2026-12-10T09:00:00Z')]);
    const after = groupShots([file(99, 'DSCF0001.JPG', '2026-12-10T09:00:00Z')]);
    expect(after[0]?.id).toBe(before[0]?.id);
  });
});

describe('which files', () => {
  const [shot] = groupShots([
    file(1, 'DSCF0001.RAF', '2026-12-10T09:00:00Z', true),
    file(2, 'DSCF0001.JPG', '2026-12-10T09:00:00Z'),
  ]);

  it('shows a shot by its JPEG', () => {
    expect(displayFile(shot!)?.format).toBe('jpeg');
  });

  it('hands over the formats asked for, else what there is', () => {
    expect(filesFor(shot!, ['raw']).map((entry) => entry.name)).toEqual(['DSCF0001.RAF']);
    expect(filesFor(shot!, ['raw', 'jpeg'])).toHaveLength(2);
    expect(filesFor(shot!, ['heif']).map((entry) => entry.name)).toEqual(['DSCF0001.JPG']);
  });
});

describe('withoutBars', () => {
  const small = { width: 640, height: 480 };
  it('finds the picture between the black bars', () => {
    expect(withoutBars(small, { width: 7728, height: 5152 })).toEqual({
      x: 0,
      y: 26,
      width: 640,
      height: 427,
    });
    expect(withoutBars(small, { width: 7728, height: 4344 })).toEqual({
      x: 0,
      y: 60,
      width: 640,
      height: 360,
    });
    expect(withoutBars(small, { width: 5152, height: 5152 })).toEqual({
      x: 80,
      y: 0,
      width: 480,
      height: 480,
    });
  });
  it('finds it in a portrait, upright or not', () => {
    const upright = { width: 480, height: 640 };
    const cut = { x: 26, y: 0, width: 427, height: 640 };
    expect(withoutBars(upright, { width: 7728, height: 5152 })).toEqual(cut);
    expect(withoutBars(upright, { width: 5152, height: 7728 })).toEqual(cut);
  });
  it('leaves alone what fits or has no known shape', () => {
    const all = { x: 0, y: 0, width: 640, height: 480 };
    expect(withoutBars(small, { width: 6864, height: 5152 })).toEqual(all);
    expect(withoutBars(small, {})).toEqual(all);
    expect(withoutBars({ width: 640, height: 426 }, { width: 7728, height: 5152 })).toEqual({
      ...all,
      height: 426,
    });
  });
});

describe('rafPreview', () => {
  it('reads where the embedded JPEG lies', () => {
    const header = new Uint8Array(160);
    header.set(new TextEncoder().encode('FUJIFILMCCD-RAW 0201FF393501'));
    const view = new DataView(header.buffer);
    view.setUint32(84, 0x200, false);
    view.setUint32(88, 1_234_567, false);
    expect(rafPreview(header)).toEqual({ offset: 0x200, length: 1_234_567 });
  });

  it('refuses anything else', () => {
    expect(rafPreview(new Uint8Array(160))).toBeUndefined();
    expect(rafPreview(new Uint8Array(10))).toBeUndefined();
  });
});

describe('matchRecipe', () => {
  const clock = { now: () => new Date('2026-12-12T00:00:00Z') };
  let id = 0;
  const ids = { uuid: () => `r${++id}` };
  const chrome: RecipeSettings = normalizeSettings({ ...DEFAULT_SETTINGS, filmSimulation: 'classicChrome' });
  const reportage = createRecipe({ name: 'Reportage', settings: { ...chrome, shadow: 1 } }, clock, ids);
  const portrait = createRecipe(
    { name: 'Portrait', settings: { ...DEFAULT_SETTINGS, filmSimulation: 'astia' } },
    clock,
    ids,
  );

  it('finds the very recipe', () => {
    expect(matchRecipe({ ...chrome, shadow: 1 }, [portrait, reportage])).toMatchObject({
      recipe: { name: 'Reportage' },
      differences: 0,
    });
  });

  it('names a close one and nothing for a stranger', () => {
    expect(matchRecipe({ ...chrome, shadow: 1, color: 2 }, [portrait, reportage])?.differences).toBe(1);
    const stranger = normalizeSettings({
      ...DEFAULT_SETTINGS,
      filmSimulation: 'acros',
      grain: { strength: 'strong', size: 'large' },
      sharpness: 3,
    });
    expect(matchRecipe(stranger, [portrait, reportage])).toBeUndefined();
  });
});
