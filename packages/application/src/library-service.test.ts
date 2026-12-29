import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, recipeFromLook, type Recipe } from '@frs/domain';
import { fileSlug, LibraryService } from './library-service';
import { MemoryRecipeStore } from './memory';
import { STARTER_RECIPES } from './seed';
import { isCameraErrorKind, cameraError } from './errors';

let counter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
let tick = 0;
const clock = { now: () => new Date(Date.UTC(2026, 11, 11, 10, 0, tick++)) };

function setup() {
  const store = new MemoryRecipeStore();
  return { store, library: new LibraryService({ store, clock, ids }) };
}

const POSTED = `Morgennebel
Film Simulation: Classic Chrome
Grain Effect: Weak, Small
Color Chrome Effect: Strong
White Balance: Auto, +1 Red & -2 Blue
Dynamic Range: DR200
Highlight: -1
Shadow: +0.5
Color: -1
Sharpness: -2
High ISO NR: -4
Clarity: 0
ISO: Auto up to 6400
Exposure Compensation: +1/3`;

describe('library', () => {
  it('seeds an empty library once', async () => {
    const { library } = setup();
    expect(await library.seedIfEmpty()).toBe(true);
    expect(await library.seedIfEmpty()).toBe(false);
    expect(await library.list()).toHaveLength(STARTER_RECIPES.length);
  });

  it('lists favourites first, then the most recently changed', async () => {
    const { library } = setup();
    const a = await library.add({ name: 'A' });
    const b = await library.add({ name: 'B' });
    await library.update({ ...a, favorite: true });
    const c = await library.add({ name: 'C' });
    expect((await library.list()).map((recipe) => recipe.name)).toEqual(['A', 'C', 'B']);
    expect(b.name).toBe('B');
    expect(c.id).not.toBe(b.id);
  });

  it('validates edits and normalises settings', async () => {
    const { library } = setup();
    const recipe = await library.add({ name: '  ' });
    expect(recipe.name).toBe('Neues Rezept');
    const updated = await library.update({
      ...recipe,
      settings: { ...recipe.settings, filmSimulation: 'acros', color: 3 },
    });
    expect(updated.settings.color).toBe(0);
    await expect(
      library.update({ ...recipe, settings: { ...recipe.settings, sharpness: 9 } }),
    ).rejects.toThrow(/sharpness/);
  });

  it('duplicates and removes', async () => {
    const { library } = setup();
    const recipe = await library.add({ name: 'Original', tags: ['x'] });
    const copy = await library.duplicate(recipe.id);
    expect(copy?.name).toBe('Original (Kopie)');
    expect(copy?.tags).toEqual(['x']);
    expect(await library.duplicate('missing')).toBeUndefined();
    await library.remove(recipe.id);
    expect((await library.list()).map((entry) => entry.name)).toEqual(['Original (Kopie)']);
  });

  it('round-trips every export format through import', async () => {
    const { library } = setup();
    const recipe = await library.add({
      name: 'Rundreise',
      settings: { ...structuredClone(DEFAULT_SETTINGS), filmSimulation: 'eterna', highlight: -1.5, color: 2 },
      advice: { iso: 'ISO 800' },
      source: { kind: 'manual', url: 'https://example.org/r', attribution: 'Jemand' },
    });
    for (const format of ['fujirecipe', 'ofr', 'text'] as const) {
      const [file] = await library.exportRecipes([recipe], format);
      expect(file?.fileName).toMatch(/^Rundreise\./);
      const preview = await library.previewImport(file!.fileName, file!.content);
      expect(preview.format).toBe(format);
      expect(preview.error).toBeUndefined();
      expect(preview.recipes[0]?.settings).toEqual(recipe.settings);
      expect(preview.recipes[0]?.name).toBe('Rundreise');
      expect(preview.recipes[0]?.id).not.toBe(recipe.id);
    }
  });

  it('exports several recipes into one .fujirecipe file', async () => {
    const { library } = setup();
    const a = await library.add({ name: 'A' });
    const b = await library.add({ name: 'B' });
    const files = await library.exportRecipes([a, b], 'fujirecipe');
    expect(files.map((file) => file.fileName)).toEqual(['rezepte.fujirecipe']);
    const preview = await library.previewImport('rezepte.fujirecipe', files[0]!.content);
    expect(preview.recipes).toHaveLength(2);
    expect(await library.accept(preview)).toHaveLength(2);
    expect(await library.list()).toHaveLength(4);
  });

  it('imports pasted text and a list of OFR documents', async () => {
    const { library } = setup();
    const text = await library.previewImport('Zwischenablage', POSTED);
    expect(text.format).toBe('text');
    expect(text.recipes[0]?.name).toBe('Morgennebel');
    expect(text.recipes[0]?.advice.exposureCompensation).toBe('+1/3');

    const [ofr] = await library.exportRecipes([text.recipes[0]!], 'ofr');
    const list = `[${ofr!.content}, {"v": 99}]`;
    const preview = await library.previewImport('liste.json', list);
    expect(preview.recipes).toHaveLength(1);
    expect(preview.issues.map((issue) => issue.where)).toContain('Rezept 2');
  });

  it('explains what it cannot import', async () => {
    const { library } = setup();
    expect((await library.previewImport('leer.txt', 'Hallo Welt')).error).toMatch(/keine Rezept/);
    expect((await library.previewImport('kaputt.json', '{"v": 2}')).error).toBeDefined();
    expect((await library.previewImport('x.fujirecipe', '{"format": "anders"}')).error).toBeDefined();
    expect((await library.previewImport('kaputt.json', '{ nicht json')).format).toBe('text');
  });

  it('imports the recipe of a Fujifilm photo', () => {
    const { library } = setup();
    const preview = library.previewExif('/Fotos/DSCF0042.JPG', {
      Make: 'FUJIFILM',
      Model: 'X-E5',
      FilmMode: 'Classic Negative',
      GrainEffectRoughness: 'Weak',
      DateTimeOriginal: '2026:11:30 10:12:00',
    });
    expect(preview.recipes[0]?.name).toBe('DSCF0042');
    expect(preview.recipes[0]?.source).toEqual({ kind: 'exif', detail: '/Fotos/DSCF0042.JPG' });
    expect(preview.recipes[0]?.notes).toContain('X-E5');
    expect(library.previewExif('canon.jpg', { Make: 'Canon' }).error).toBeDefined();
  });

  it('turns camera slots and looks into recipes', () => {
    const { library } = setup();
    expect(library.fromCamera('', DEFAULT_SETTINGS, 'C3').name).toBe('Von C3');
    const suggestion = recipeFromLook({
      meanLuma: 0.5,
      p02: 0.02,
      p50: 0.5,
      p98: 0.97,
      shadowShare: 0.1,
      highlightShare: 0.05,
      meanChroma: 0.2,
      p90Chroma: 0.4,
      warmth: 0.05,
      tint: 0,
      splitTone: 0,
      texture: 0.05,
      blueShare: 0.03,
      samples: 1,
    });
    const recipe: Recipe = library.fromLook(suggestion, { kind: 'look' });
    expect(recipe.notes).toBe(suggestion.reasons.join('\n'));
    expect(library.fromLook(suggestion, { kind: 'claude' }, 'Eigene Notiz').notes).toBe('Eigene Notiz');
  });

  it('makes safe file names', () => {
    expect(fileSlug('A/B: "C"?')).toBe('AB C');
    expect(fileSlug('   ')).toBe('rezept');
  });
});

describe('errors', () => {
  it('knows its kinds', () => {
    expect(isCameraErrorKind('NO_CAMERA')).toBe(true);
    expect(isCameraErrorKind('NOPE')).toBe(false);
    expect(cameraError('TIMEOUT', 'x', 'y')).toEqual({ kind: 'TIMEOUT', message: 'x', detail: 'y' });
  });
});
