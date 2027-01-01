import { describe, expect, it } from 'vitest';
import type { Folder } from './folder';
import { PreferenceStore } from './stores';
import { offsetFor, otherView, railOffset, type ListPlace } from './views';

const place = (change: Partial<ListPlace> = {}): ListPlace => ({
  count: 40,
  row: 92,
  room: 460,
  offset: 0,
  ...change,
});

describe('the two views of the recipes', () => {
  it('leads back with a second tap', () => {
    expect(otherView('photo')).toBe('list');
    expect(otherView(otherView('photo'))).toBe('photo');
  });

  it('is remembered, and is the photo for everyone who has never chosen', async () => {
    const files = new Map([['preferences.json', '{"accent":"blue","lastRecipe":"a"}']]);
    const folder = {
      text: (name: string) => Promise.resolve(files.get(name)),
      write: (name: string, text: string) => Promise.resolve(void files.set(name, text)),
    } as unknown as Folder;
    const before = await new PreferenceStore(folder).get();
    expect(before).toMatchObject({ view: 'photo', accent: 'blue', lastRecipe: 'a' });
    await new PreferenceStore(folder).set({ ...before, view: 'list' });
    expect(await new PreferenceStore(folder).get()).toEqual({ ...before, view: 'list' });
    files.set('preferences.json', '{"accent":"blue","view":"carousel"}');
    expect(await new PreferenceStore(folder).get()).toMatchObject({ view: 'photo', accent: 'blue' });
  });
});

describe('where the list stands', () => {
  it('stays where it was while the recipe is in sight', () => {
    expect(offsetFor(0, place())).toBe(0);
    expect(offsetFor(4, place())).toBe(0);
    expect(offsetFor(12, place({ offset: 1000 }))).toBe(1000);
  });

  it('puts a recipe out of sight in the middle', () => {
    expect(offsetFor(20, place())).toBe(20 * 92 - (460 - 92) / 2);
    expect(offsetFor(10, place({ offset: 3000 }))).toBe(10 * 92 - (460 - 92) / 2);
    // Half a row is not in sight.
    expect(offsetFor(5, place())).toBeGreaterThan(0);
  });

  it('never goes beyond its ends', () => {
    expect(offsetFor(39, place())).toBe(40 * 92 - 460);
    expect(offsetFor(1, place({ offset: 3000 }))).toBe(0);
    for (const count of [1, 2, 5])
      for (let at = 0; at < count; at += 1) expect(offsetFor(at, place({ count, offset: 700 }))).toBe(0);
  });

  it('shows every recipe whole, wherever it stood before', () => {
    for (const room of [300, 460, 610])
      for (const offset of [0, 777, 3200])
        for (let at = 0; at < 40; at += 1) {
          const to = offsetFor(at, place({ room, offset }));
          expect(at * 92).toBeGreaterThanOrEqual(to);
          expect((at + 1) * 92).toBeLessThanOrEqual(to + room);
        }
  });

  it('knows no recipe', () => {
    expect(offsetFor(-1, place({ count: 0, offset: 100 }))).toBe(0);
  });
});

describe('the row of small photos', () => {
  const row = { count: 20, step: 72, tile: 64, width: 393, margin: 28 };
  const middle = (place: number): number => 28 + place * 72 + 32 - railOffset(place, row);

  it('keeps the recipe in the middle, and goes along without a jump', () => {
    expect(middle(8)).toBeCloseTo(393 / 2);
    expect(railOffset(8.5, row) - railOffset(8, row)).toBeCloseTo(36);
  });

  it('stands still at both ends', () => {
    expect(railOffset(0, row)).toBe(0);
    expect(railOffset(1, row)).toBe(0);
    // The last one ends on the margin.
    expect(railOffset(19, row)).toBe(28 + 19 * 72 + 64 + 28 - 393);
    expect(railOffset(2, { ...row, count: 3 })).toBe(0);
  });
});
