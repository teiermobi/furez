import { DEFAULT_SETTINGS, FILM_SIMULATIONS, normalizeSettings, type RecipeSettings } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { de } from '../i18n/de';
import { en } from '../i18n/en';
import type { Strings } from '../i18n/strings';
import {
  along,
  atPoint,
  atStop,
  between,
  chosenness,
  controlsOf,
  lengthOf,
  offsetAt,
  placeAt,
  stopsOf,
  wordsOf,
  type Control,
} from './instrument';

const settings = (change: Partial<RecipeSettings> = {}): RecipeSettings =>
  normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), ...change });
const find = (id: Control['id'], from: RecipeSettings, t: Strings = de): Control => {
  const control = controlsOf(from, t).find((one) => one.id === id);
  if (!control) throw new Error(`no ${id}`);
  return control;
};

describe('the two dials of a recipe', () => {
  it('has a setting for every row of the camera, untouched to begin with', () => {
    const controls = controlsOf(settings(), de);
    expect(controls.map(({ id }) => id)).toEqual([
      'film',
      'range',
      'grain',
      'colorChrome',
      'colorChromeBlue',
      'whiteBalance',
      'shift',
      'highlight',
      'shadow',
      'color',
      'sharpness',
      'noiseReduction',
      'clarity',
    ]);
    expect(controls.filter(({ touched }) => touched)).toEqual([]);
  });

  it('says what makes this recipe', () => {
    const touched = controlsOf(
      settings({
        filmSimulation: 'classicChrome',
        shadow: 1.5,
        whiteBalance: { mode: 'auto', shiftRed: 0, shiftBlue: 2 },
      }),
      de,
    ).filter((one) => one.touched);
    expect(touched.map(({ id }) => id)).toEqual(['film', 'shift', 'shadow']);
  });

  it('finds every stop again that it set', () => {
    const starts = [
      settings({ whiteBalance: { mode: 'kelvin', kelvin: 5200, shiftRed: 1, shiftBlue: -2 } }),
      settings({ filmSimulation: 'acros' }),
    ];
    for (const start of starts)
      for (const control of controlsOf(start, de)) {
        if (control.kind === 'plane') {
          const moved = find(control.id, atPoint(start, control.id, -4, 7));
          expect(moved).toMatchObject({ x: -4, y: 7, touched: true });
          continue;
        }
        along(start, control.id).forEach((recipe, stop) => {
          expect(find(control.id, recipe), `${control.id} ${String(stop)}`).toMatchObject({ place: stop });
        });
      }
  });

  it('names every stop of a band of words, in both languages', () => {
    for (const t of [de, en])
      for (const control of controlsOf(settings(), t)) {
        if (control.kind !== 'words') continue;
        const recipes = along(settings(), control.id);
        const words = wordsOf(control.id, t) ?? [];
        expect(words).toHaveLength(recipes.length);
        expect(new Set(words).size).toBe(words.length);
        // The word under the mark is the one the wheel says beside the setting.
        recipes.forEach((recipe, stop) => {
          expect(find(control.id, recipe, t).value).toBe(words[stop]);
        });
      }
  });

  it('keeps the colours of a recipe while it turns past a black-and-white film', () => {
    const start = settings({ color: 3, colorChrome: 'strong' });
    const films = along(start, 'film');
    expect(films[FILM_SIMULATIONS.indexOf('acros')]).toMatchObject({ color: 0, colorChrome: 'off' });
    expect(films[FILM_SIMULATIONS.indexOf('velvia')]).toMatchObject({ color: 3, colorChrome: 'strong' });
  });

  it('has the priority behind the plain ranges, and leads back from it', () => {
    expect(wordsOf('range', de)).toEqual([
      'Auto',
      'DR100',
      'DR200',
      'DR400',
      'Priorität Auto',
      'Priorität Schwach',
      'Priorität Stark',
    ]);
    const priority = atStop(settings({ highlight: 2 }), 'range', 5);
    expect(priority.dynamicRangePriority).toBe('weak');
    expect(controlsOf(priority, de).map(({ id }) => id)).not.toContain('highlight');
    expect(atStop(priority, 'range', 2)).toMatchObject({
      dynamicRange: 'dr200',
      dynamicRangePriority: 'off',
    });
  });

  it('starts a temperature at noon, and leaves one that lies between two stops alone', () => {
    const modes = along(settings(), 'whiteBalance');
    const kelvin = modes.find(({ whiteBalance }) => whiteBalance.mode === 'kelvin');
    expect(kelvin?.whiteBalance.kelvin).toBe(5500);
    const odd = settings({ whiteBalance: { mode: 'kelvin', kelvin: 5270, shiftRed: 0, shiftBlue: 0 } });
    expect(find('kelvin', odd)).toMatchObject({ place: 55.4, value: '5.270 K' });
  });

  it('draws whole steps longer than halves, and zero the longest', () => {
    expect([0, 1, 2, 4].map((stop) => lengthOf('highlight', stop))).toEqual([1, 0, 1, 2]);
    expect([0, 3, 4].map((stop) => lengthOf('color', stop))).toEqual([0, 0, 2]);
    // 2500, 2550, 2600, 3000
    expect([0, 1, 2, 10].map((stop) => lengthOf('kelvin', stop))).toEqual([1, undefined, 0, 2]);
  });
});

describe('a band of words', () => {
  const stops = stopsOf([100, 40, 60], 20);

  it('has its stops in the middle of the words', () => {
    expect(stops).toEqual([0, 90, 160]);
    expect(stopsOf([], 20)).toEqual([]);
  });

  it('knows the place for every distance, and the other way round', () => {
    expect([0, 45, 90, 125, 160].map((offset) => placeAt(stops, offset))).toEqual([0, 0.5, 1, 1.5, 2]);
    for (const place of [-0.3, 0, 0.4, 1, 1.7, 2, 2.4])
      expect(placeAt(stops, offsetAt(stops, place))).toBeCloseTo(place, 10);
    expect([placeAt([], 10), offsetAt([], 1), placeAt([0], 10), offsetAt([0], 1)]).toEqual([0, 0, 0, 0]);
  });

  it('always has one lit, and hands over in the middle between two', () => {
    for (let place = 0; place <= 2; place += 0.01) {
      const lit = [0, 1, 2].map((stop) => chosenness(stop, place));
      expect(lit.reduce((sum, one) => sum + one)).toBeCloseTo(1, 10);
    }
    expect([chosenness(1, 1.4), chosenness(1, 1.5), chosenness(1, 1.6)]).toEqual([1, 0.5, 0]);
  });

  it('goes straight from one number to the next', () => {
    expect([-1, 0, 0.5, 1, 5].map((place) => between([10, 20], place))).toEqual([10, 10, 15, 20, 20]);
    expect(between([], 0)).toBe(0);
  });
});
