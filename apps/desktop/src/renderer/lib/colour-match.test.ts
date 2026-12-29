import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, type RecipeSettings } from '@frs/domain';
import {
  CLOSE,
  closerFilms,
  difference,
  exposureFor,
  formatExposure,
  matchColours,
  missOf,
  oklab,
  TOLERANCE,
} from './colour-match';
import { lchOf, rgbOfLch } from './oklch';
import type { Rgb } from './preview';
import { REFERENCES, signatureOf } from './signature';

const chrome: RecipeSettings = normalizeSettings({
  ...DEFAULT_SETTINGS,
  filmSimulation: 'classicChrome',
  dynamicRangePriority: 'off',
  whiteBalance: { mode: 'auto', shiftRed: 0, shiftBlue: 0 },
  color: 0,
  highlight: 0,
  shadow: 0,
  colorChrome: 'off',
  colorChromeBlue: 'off',
});
const SKIN = 4;
const LIGHT = 5;

describe('oklab', () => {
  it('puts white at lightness 1 and black at 0, both without colour', () => {
    const [l, a, b] = oklab([1, 1, 1]);
    expect(l).toBeCloseTo(1, 3);
    expect(Math.abs(a) + Math.abs(b)).toBeLessThan(1e-3);
    expect(oklab([0, 0, 0])[0]).toBeCloseTo(0, 6);
    expect(difference([0.5, 0.5, 0.5], [0.5, 0.5, 0.5])).toBe(0);
  });
});

describe('matchColours', () => {
  it('leaves a recipe alone when nothing is wanted', () => {
    const match = matchColours({ base: chrome, reference: chrome, wanted: [] });
    expect(match.settings).toEqual(chrome);
    expect(match.error).toBeCloseTo(0, 9);
  });

  it('finds the settings back from the colours they give', () => {
    const tuned = normalizeSettings({
      ...chrome,
      whiteBalance: { mode: 'auto', shiftRed: 4, shiftBlue: -3 },
      color: 2,
      highlight: -1,
      shadow: 1.5,
      colorChrome: 'strong',
    });
    const wanted = signatureOf(tuned);
    const match = matchColours({ base: chrome, reference: chrome, wanted });
    // Several settings can give the same colours; what has to come back are the colours, and the direction.
    for (const miss of match.misses) expect(miss).toBeLessThan(CLOSE.exact);
    match.signature.forEach((rgb, index) => {
      expect(difference(rgb, wanted[index]!)).toBeLessThan(CLOSE.near);
    });
    const { shiftRed, shiftBlue } = match.settings.whiteBalance;
    expect(shiftRed).toBeGreaterThan(0);
    expect(shiftBlue).toBeLessThan(0);
    expect(Math.abs(shiftRed - 4) + Math.abs(shiftBlue + 3)).toBeLessThanOrEqual(4);
  });

  it('moves nothing for a wish too small to see', () => {
    const shadow = REFERENCES.findIndex((entry) => entry.id === 'shadow');
    const given = signatureOf(chrome)[shadow]!;
    // A near-black turned to another hue: on screen it stays the same near-black.
    const turned = rgbOfLch({ ...lchOf(given), h: (lchOf(given).h + 60) % 360 });
    expect(missOf(shadow, given, turned)).toBeLessThan(TOLERANCE);
    const wanted = REFERENCES.map((_, index) => (index === shadow ? turned : undefined));
    const match = matchColours({ base: chrome, reference: chrome, wanted });
    expect(match.settings).toEqual(chrome);
  });

  it('warms the white balance for warmer skin and keeps the rest close', () => {
    const before = signatureOf(chrome);
    const skin = before[SKIN]!;
    const warmer: Rgb = [Math.min(1, skin[0] + 0.06), skin[1], Math.max(0, skin[2] - 0.06)];
    const wanted: (Rgb | undefined)[] = [];
    wanted[SKIN] = warmer;
    const match = matchColours({ base: chrome, reference: chrome, wanted });
    const shift = match.settings.whiteBalance.shiftRed - match.settings.whiteBalance.shiftBlue;
    expect(shift).toBeGreaterThan(0);
    expect(match.misses[SKIN]).toBeLessThan(difference(skin, warmer));
  });

  it('tones a black-and-white film with its monochromatic colour', () => {
    const mono = normalizeSettings({ ...chrome, filmSimulation: 'acros' });
    const before = signatureOf(mono);
    const light = before[LIGHT]!;
    const wanted: (Rgb | undefined)[] = [];
    wanted[LIGHT] = [Math.min(1, light[0] + 0.05), light[1], Math.max(0, light[2] - 0.05)];
    const match = matchColours({ base: mono, reference: mono, wanted });
    expect(match.settings.filmSimulation).toBe('acros');
    expect(match.settings.monochromaticColor.warmCool).toBeGreaterThan(0);
    expect(match.settings.color).toBe(0);
  });

  it('keeps the tones alone while D-Range Priority decides them', () => {
    const priority = normalizeSettings({ ...chrome, dynamicRangePriority: 'strong' });
    const wanted: (Rgb | undefined)[] = [];
    wanted[LIGHT] = [1, 1, 1];
    const match = matchColours({ base: priority, reference: priority, wanted });
    expect(match.settings.highlight).toBe(0);
    expect(match.settings.shadow).toBe(0);
  });
});

describe('closerFilms', () => {
  it('suggests nothing when the own film already hits', () => {
    const wanted = signatureOf(chrome);
    const wish = { base: chrome, reference: chrome, wanted };
    expect(closerFilms(wish, matchColours(wish))).toEqual([]);
  });

  it('suggests a colour film when a black-and-white film is asked for colour', () => {
    const mono = normalizeSettings({ ...chrome, filmSimulation: 'acros' });
    const wanted = signatureOf(normalizeSettings({ ...chrome, filmSimulation: 'velvia' }));
    const wish = { base: mono, reference: mono, wanted };
    const films = closerFilms(wish, matchColours(wish));
    expect(films.length).toBeGreaterThan(0);
    expect(films[0]?.match.misses.every((miss) => miss < CLOSE.near)).toBe(true);
  });
});

describe('exposure', () => {
  it('names the exposure that would bring a colour to the brightness wanted, in thirds', () => {
    expect(exposureFor([0.5, 0.4, 0.3], [0.5, 0.4, 0.3])).toBe(0);
    const brighter = exposureFor([0.4, 0.3, 0.25], [0.6, 0.48, 0.4]);
    expect(brighter).toBeGreaterThan(0);
    expect(Number.isInteger(brighter * 3)).toBe(true);
    expect(exposureFor([0.6, 0.5, 0.4], [0.3, 0.25, 0.2])).toBeLessThan(0);
    expect(formatExposure(2 / 3)).toBe('+⅔ EV');
    expect(formatExposure(-4 / 3)).toBe('−1⅓ EV');
    expect(formatExposure(1)).toBe('+1 EV');
  });
});
