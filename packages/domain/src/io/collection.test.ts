import { describe, expect, it } from 'vitest';
import file from '../../../../recipes/collection.json';
import mapJson from '../../maps/fs-map.x-e5.json';
import { parseFsMap, patchFsSlot, readFsSlots } from '../codec/fs-codec';
import { cameraSlotName, encodeSlot, verifySlot } from '../codec/slot-codec';
import { createRecipe, sameSettings } from '../recipe/recipe';
import { syntheticSettingsFile } from '../test-support';
import {
  collectionSections,
  readCollection,
  recipeFromCollection,
  takeCollection,
  takenFromCollection,
  type Collection,
  type CollectionEntry,
} from './collection';

function read(json: unknown): Collection {
  const collection = takeCollection(json);
  if (!collection.ok) throw new Error(collection.error);
  return collection.value;
}

/** One entry of the file, with changes. */
const entry = (changes: object = {}) => ({ ...file.recipes[0], ...changes });
const first = (): CollectionEntry => read({ ...file, recipes: [entry()] }).recipes[0]!;

/** This is what checks a suggestion: see recipes/README.md. */
describe('recipes/collection.json', () => {
  const { groups, recipes, updated } = read(file);

  it('holds nothing an app would leave out, change or not know', () => {
    // Reading drops unknown fields, entries out of range, ids that are there twice and settings that do not apply.
    expect({ groups, recipes }).toEqual({ groups: file.groups, recipes: file.recipes });
  });

  it.each(recipes.map((recipe) => [recipe.id, recipe] as const))('%s fits', (_, recipe) => {
    const { name, purpose, group, added, scenes, settings, advice } = recipe;
    expect(groups.map(({ id }) => id)).toContain(group);
    expect(added <= updated).toBe(true);
    expect(new Set(scenes).size).toBe(scenes.length);
    expect(scenes.length).toBeGreaterThan(0);
    for (const language of ['de', 'en'] as const) {
      // Whole on the camera, and on one line on a small phone.
      expect(cameraSlotName(`${name[language]}!`)).toMatch(/^[A-Z].*!$/);
      expect(name[language].length).toBeLessThanOrEqual(20);
      expect(purpose[language].length).toBeLessThanOrEqual(32);
    }
    // What the X-E5 asks for: DR200 from ISO 250 on, DR400 from ISO 500 on.
    const least = { auto: 0, dr100: 0, dr200: 250, dr400: 500 }[settings.dynamicRange];
    expect(advice.minIso ?? 0).toBeGreaterThanOrEqual(least);
  });

  it.each(recipes.map((recipe) => [recipe.id, recipe] as const))(
    '%s can be written to the X-E5',
    (_, { name, settings }) => {
      const raw = Object.fromEntries([...encodeSlot(settings)].map(([code, value]) => [code, value]));
      expect(verifySlot(settings, raw)).toEqual([]);
      const map = parseFsMap(mapJson);
      const patch = patchFsSlot(map, syntheticSettingsFile(), 0, settings, { name: name.de });
      expect({ kept: patch.kept, unsupported: patch.unsupported }).toEqual({ kept: [], unsupported: [] });
      expect(sameSettings(readFsSlots(map, patch.file)[0]!.settings, settings)).toBe(true);
    },
  );

  it('says every name once', () => {
    for (const language of ['de', 'en'] as const)
      expect(new Set(recipes.map(({ name }) => name[language])).size).toBe(recipes.length);
  });
});

describe('reading a collection', () => {
  it('leaves out single entries that do not hold up, and reads the rest', () => {
    const { recipes } = read({
      ...file,
      recipes: [
        entry({ id: 'good', later: 'a field of a newer app' }),
        entry({ id: 'Not An Id' }),
        entry({ id: 'no-english', name: { de: 'Nur Deutsch' } }),
        entry({ id: 'too-warm', settings: { ...file.recipes[0]!.settings, color: 9 } }),
        entry({ id: 'good', name: { de: 'Doppelt', en: 'Twice' } }),
        entry({ id: 'new-scene', scenes: ['underwater', 'night', 'street'] }),
        null,
      ],
    });
    expect(recipes.map(({ id }) => id)).toEqual(['good', 'new-scene']);
    expect(recipes[0]).toEqual({ ...entry(), id: 'good' });
    expect(recipes[1]!.scenes).toEqual(['night', 'street']);
  });

  it('refuses what is no collection, and knows one of a later app', () => {
    const reason = (text: string) => {
      const collection = readCollection(text);
      return collection.ok ? undefined : collection.error;
    };
    expect(reason('<html>')).toBe('unreadable');
    expect(reason('[]')).toBe('unreadable');
    expect(reason(JSON.stringify({ ...file, format: 'something' }))).toBe('unreadable');
    expect(reason(JSON.stringify({ ...file, recipes: [] }))).toBe('unreadable');
    expect(reason(JSON.stringify({ ...file, schemaVersion: 2, recipes: { all: 'different' } }))).toBe(
      'newer',
    );
  });

  it('puts the recipes under their groups, and those of an unknown one last', () => {
    const sections = collectionSections(
      read({
        ...file,
        groups: [
          { id: 'second', order: 2, name: { de: 'Zwei', en: 'Two' } },
          { id: 'empty', order: 3, name: { de: 'Leer', en: 'Empty' } },
          { id: 'first', order: 1, name: { de: 'Eins', en: 'One' } },
        ],
        recipes: [
          entry({ id: 'a', group: 'of-a-later-app' }),
          entry({ id: 'b', group: 'second' }),
          entry({ id: 'c', group: 'first' }),
          entry({ id: 'd', group: 'first' }),
        ],
      }),
    );
    expect(sections.map(({ name, recipes }) => [name?.en, recipes.map(({ id }) => id)])).toEqual([
      ['One', ['c', 'd']],
      ['Two', ['b']],
      [undefined, ['a']],
    ]);
  });
});

describe('taking a recipe', () => {
  it('makes an own one in the language of the person', () => {
    const recipe = first();
    expect(recipeFromCollection(recipe, 'de')).toEqual({
      name: 'Goldene Stunde',
      notes: 'Tiefe Sonne, warme Haut',
      settings: recipe.settings,
      advice: { iso: 'ab 500', exposureCompensation: '0 … +2/3' },
      source: { kind: 'collection', detail: 'golden-hour' },
    });
    expect(recipeFromCollection(recipe, 'en').advice?.iso).toBe('500 or more');
    expect(recipeFromCollection({ ...recipe, advice: {} }, 'en').advice).toEqual({});
  });

  it('is known again among the own ones, also under another name', () => {
    let count = 0;
    const own = (at: string, name: string, collection?: string) =>
      createRecipe(
        { name, ...(collection ? { source: { kind: 'collection', detail: collection } } : {}) },
        { now: () => new Date(at) },
        { uuid: () => `00000000-0000-4000-8000-00000000000${String(++count)}` },
      );
    const taken = takenFromCollection([
      own('2026-12-30T12:00:00Z', 'Copy', 'golden-hour'),
      own('2026-12-30T11:00:00Z', 'My evening', 'golden-hour'),
      own('2026-12-30T10:00:00Z', 'Golden Hour'),
    ]);
    expect([...taken].map(([id, { name }]) => [id, name])).toEqual([['golden-hour', 'My evening']]);
  });
});
