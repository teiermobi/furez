import { DEFAULT_SETTINGS, normalizeSettings, type RecipeSettings } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { controlsOf } from '../core/controls';
import { de } from '../i18n/de';
import { recipeLayout, singleLayout } from './layout';

const PHONES = {
  small: { window: { width: 375, height: 667 }, foot: 28 },
  usual: { window: { width: 393, height: 852 }, foot: 34 },
  large: { window: { width: 440, height: 956 }, foot: 34 },
};
const all = (change: Partial<RecipeSettings> = {}) =>
  controlsOf(normalizeSettings({ ...DEFAULT_SETTINGS, ...change }), de);
const everything = [
  ...all(),
  ...all({ filmSimulation: 'acros' }),
  ...all({ whiteBalance: { mode: 'kelvin', kelvin: 5200, shiftRed: 0, shiftBlue: 0 } }),
];

describe('the page of a recipe', () => {
  for (const [name, { window, foot }] of Object.entries(PHONES)) {
    const layout = recipeLayout(window, foot);
    it(`shows all settings at once on a ${name} phone`, () => {
      const { photo, film, row, bottom } = layout.overview;
      expect(photo + film + 6 * row).toBeLessThanOrEqual(bottom);
      expect(photo).toBeGreaterThan(window.height * 0.29);
      expect(row).toBeGreaterThanOrEqual(44);
    });
    it(`shows all of one setting at once on a ${name} phone`, () => {
      for (const control of everything) {
        const single = singleLayout(layout, control);
        expect(single.scrolls, control.id).toBe(false);
        expect(single.photo).toBeGreaterThan(window.height * 0.22);
        expect(single.photo).toBeLessThanOrEqual(layout.photo.height);
        if (control.kind === 'words') expect(single.row).toBeGreaterThanOrEqual(name === 'small' ? 34 : 40);
      }
    });
  }

  it('keeps the height of the photo for whoever wants less motion', () => {
    const layout = recipeLayout(PHONES.usual.window, PHONES.usual.foot, { still: true });
    for (const control of everything) {
      const { photo, scrolls } = singleLayout(layout, control);
      expect(photo).toBeLessThanOrEqual(layout.overview.photo);
      expect(scrolls).toBe(false);
    }
  });

  it('scrolls with large letters instead of cutting something off', () => {
    const layout = recipeLayout(PHONES.small.window, PHONES.small.foot, { grown: 1.4 });
    const { photo, film, row, bottom } = layout.overview;
    expect(photo + film + 6 * row).toBeGreaterThan(bottom);
    expect(photo).toBeGreaterThanOrEqual(200);
  });
});
