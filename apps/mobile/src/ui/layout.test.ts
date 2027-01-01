import { DEFAULT_SETTINGS, normalizeSettings, type RecipeSettings } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { controlsOf } from '../core/controls';
import { de } from '../i18n/de';
import { homeLayout, NAMES, photoTop, recipeLayout, singleLayout, TITLE } from './layout';

const PHONES = {
  small: { window: { width: 375, height: 667 }, head: 20, foot: 28 },
  usual: { window: { width: 393, height: 852 }, head: 51, foot: 34 },
  large: { window: { width: 440, height: 956 }, head: 54, foot: 34 },
};
const all = (change: Partial<RecipeSettings> = {}) =>
  controlsOf(normalizeSettings({ ...DEFAULT_SETTINGS, ...change }), de);
const everything = [
  ...all(),
  ...all({ filmSimulation: 'acros' }),
  ...all({ whiteBalance: { mode: 'kelvin', kelvin: 5200, shiftRed: 0, shiftBlue: 0 } }),
];

describe('the page of a recipe', () => {
  for (const [name, { window, ...edges }] of Object.entries(PHONES)) {
    const layout = recipeLayout(window, edges);
    const top = photoTop(edges.head);
    it(`shows all settings at once on a ${name} phone`, () => {
      const { photo, title, top: settings, height, film, cell, columns, bottom } = layout.overview;
      expect(title).toBeGreaterThan(photo);
      expect(settings).toBeGreaterThan(title + TITLE);
      expect(settings + height).toBeLessThanOrEqual(bottom);
      expect(photo - top).toBeGreaterThan(window.height * 0.2);
      expect(Math.min(film, cell)).toBeGreaterThanOrEqual(44);
      expect(columns).toBe(3);
    });
    it(`shows all of one setting at once on a ${name} phone`, () => {
      for (const control of everything) {
        const single = singleLayout(layout, control);
        expect(single.scrolls, control.id).toBe(false);
        expect(single.photo - top, control.id).toBeGreaterThan(window.height * 0.1);
        expect(single.photo).toBeLessThanOrEqual(top + layout.photo.height);
        expect(single.top).toBeGreaterThanOrEqual(single.photo);
        if (control.kind === 'words') expect(single.row).toBeGreaterThanOrEqual(name === 'small' ? 34 : 38);
      }
    });
  }

  it('keeps the height of the photo for whoever wants less motion', () => {
    const layout = recipeLayout(PHONES.usual.window, PHONES.usual, { still: true });
    for (const control of everything) {
      const { photo, scrolls } = singleLayout(layout, control);
      expect(photo).toBeLessThanOrEqual(layout.overview.photo);
      expect(scrolls).toBe(false);
    }
  });

  it('scrolls with large letters instead of cutting something off', () => {
    const layout = recipeLayout(PHONES.small.window, PHONES.small, { grown: 1.4 });
    const { photo, top, height, columns, bottom } = layout.overview;
    expect(columns).toBe(2);
    expect(top + height).toBeGreaterThan(bottom);
    expect(photo - layout.top).toBeGreaterThanOrEqual(110);
  });
});

describe('the first page', () => {
  const PAGES = {
    small: { window: PHONES.small.window, head: 20, foot: 77 },
    usual: { window: PHONES.usual.window, head: 51, foot: 111 },
    large: { window: PHONES.large.window, head: 54, foot: 111 },
  };
  for (const [name, { window, head, foot }] of Object.entries(PAGES))
    for (const grown of [1, 1.15])
      it(`has room for the photo, the name and the other recipes on a ${name} phone, letters ${String(grown)}`, () => {
        const { photo, top, names, rail, tile } = homeLayout(window, { head, foot, grown });
        expect(top).toBeGreaterThan(head + 44);
        expect(photo.width).toBe(window.width - 28);
        // Upright like the photos of a phone, and the largest thing on the page.
        expect(photo.height).toBeGreaterThan(photo.width);
        expect(photo.height).toBeGreaterThan(window.height * 0.5);
        expect(names).toBeGreaterThan(top + photo.height);
        expect(rail).toBeGreaterThan(names + NAMES * grown);
        expect(rail + tile).toBeLessThanOrEqual(window.height - foot);
        expect(tile).toBeGreaterThanOrEqual(56);
      });
});
