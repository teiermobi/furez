import { DEFAULT_SETTINGS, FILM_SIMULATIONS, normalizeSettings, type RecipeSettings } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { de } from '../i18n/de';
import { en } from '../i18n/en';
import type { Strings } from '../i18n/strings';
import { controlsOf, ticksOf, withChoice, withNumber, withPoint, type Control, type Words } from './controls';

const settings = (change: Partial<RecipeSettings> = {}): RecipeSettings =>
  normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), ...change });
const find = (id: Control['id'], from: RecipeSettings, t: Strings = de): Control => {
  const control = controlsOf(from, t).find((one) => one.id === id);
  if (!control) throw new Error(`no ${id}`);
  return control;
};
const words = (id: Control['id'], from: RecipeSettings = settings(), t: Strings = de): Words => {
  const control = find(id, from, t);
  if (control.kind !== 'words') throw new Error(`${id} has no words`);
  return control;
};
const byKelvin = (kelvin: number): RecipeSettings =>
  settings({ whiteBalance: { mode: 'kelvin', kelvin, shiftRed: 1, shiftBlue: -2 } });

describe('the settings of a recipe', () => {
  it('has one for every row of the camera, untouched to begin with', () => {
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

  it('finds everything again that it set', () => {
    for (const start of [byKelvin(5200), settings({ filmSimulation: 'acros' })])
      for (const control of controlsOf(start, de)) {
        if (control.kind === 'plane') {
          const moved = find(control.id, withPoint(start, control.id, -4, 7));
          expect(moved).toMatchObject({ x: -4, y: 7, touched: true });
        } else if (control.kind === 'number') {
          for (const { value } of ticksOf(control.scaled))
            expect(find(control.id, withNumber(start, control.id, value))).toMatchObject({
              scaled: { number: value },
              touched: value !== 0,
            });
        } else {
          for (const { choice } of control.columns.flat())
            expect(words(control.id, withChoice(start, control.id, choice)).chosen).toBe(choice);
        }
      }
  });

  it('has every word in sight once, in both languages, and says the chosen one', () => {
    for (const t of [de, en])
      for (const control of controlsOf(settings(), t)) {
        if (control.kind !== 'words') continue;
        const all = control.columns.flat();
        expect(new Set(all.map(({ word }) => word)).size, control.id).toBe(all.length);
        for (const { choice, word } of all) {
          const { value } = find(control.id, withChoice(settings(), control.id, choice), t);
          const said = word === t.values.byKelvin ? '5.500 K'.replace('.', t === de ? '.' : ',') : word;
          // One film has a shorter name here, so that two columns fit.
          expect(value).toBe(said === 'Bleach Bypass' ? `Eterna ${said}` : said);
        }
      }
  });

  it('has the colour films on the left and the black-and-white ones on the right', () => {
    const [colour, mono] = words('film').columns.map((column) => column.map(({ word }) => word));
    expect(colour).toHaveLength(11);
    expect(colour?.at(-1)).toBe('Bleach Bypass');
    expect(mono?.[0]).toBe('Acros');
    expect(mono).toHaveLength(FILM_SIMULATIONS.length - 11);
  });

  it('has the priority beside the plain ranges, and leads back from it', () => {
    expect(words('range').columns.map((column) => column.map(({ word }) => word))).toEqual([
      ['Auto', 'DR100', 'DR200', 'DR400'],
      ['Priorität Auto', 'Priorität Schwach', 'Priorität Stark'],
    ]);
    const priority = withChoice(settings({ highlight: 2 }), 'range', 5);
    expect(priority.dynamicRangePriority).toBe('weak');
    expect(controlsOf(priority, de).map(({ id }) => id)).not.toContain('highlight');
    expect(withChoice(priority, 'range', 2)).toMatchObject({
      dynamicRange: 'dr200',
      dynamicRangePriority: 'off',
    });
  });

  it('has the temperature with the white balance, and only when it goes by one', () => {
    expect(words('whiteBalance').scaled).toBeUndefined();
    const control = words('whiteBalance', byKelvin(5270));
    expect(control).toMatchObject({ value: '5.270 K', touched: true, scaled: { number: 5270 } });
    expect(controlsOf(byKelvin(5270), de).map(({ label }) => label)).not.toContain('Farbtemperatur');
    // It starts at noon.
    const kelvin = control.columns.flat().find(({ word }) => word === 'Kelvin')?.choice ?? 0;
    expect(withChoice(settings(), 'whiteBalance', kelvin).whiteBalance.kelvin).toBe(5500);
  });
});

describe('the marks of a scale', () => {
  const lengths = (control: Control) =>
    control.kind === 'number' ? ticksOf(control.scaled).map(({ length }) => length) : [];

  it('draws whole steps longer than halves, and zero the longest', () => {
    expect(lengths(find('highlight', settings()))).toEqual([1, 0, 1, 0, 2, 0, 1, 0, 1, 0, 1, 0, 1]);
    expect(lengths(find('color', settings()))).toEqual([1, 1, 1, 1, 2, 1, 1, 1, 1]);
  });

  it('names whole numbers, and of the temperatures only the thousands', () => {
    const named = (control: Control) =>
      (control.kind === 'number' || (control.kind === 'words' && control.scaled)
        ? ticksOf(control.scaled!)
        : []
      )
        .filter((tick) => tick.named)
        .map(({ value }) => value);
    expect(named(find('shadow', settings()))).toEqual([-2, -1, 0, 1, 2, 3, 4]);
    expect(named(find('whiteBalance', byKelvin(5200)))).toEqual([
      3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
    ]);
  });
});
