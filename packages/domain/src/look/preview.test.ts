import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../recipe/recipe';
import { FILM_SIMULATIONS, type RecipeSettings } from '../recipe/schema';
import { grainOf, lookParameters, lookTransform, type Rgb } from './preview';

const look = (change: Partial<RecipeSettings>, input: Rgb): Rgb =>
  lookTransform({ ...structuredClone(DEFAULT_SETTINGS), ...change })(input);
const spread = ([r, g, b]: Rgb): number => Math.max(r, g, b) - Math.min(r, g, b);
const SKIN: Rgb = [0.86, 0.65, 0.53];
const SKY: Rgb = [0.42, 0.62, 0.86];

describe('the preview of a recipe', () => {
  it('leaves a neutral photo alone with the factory settings', () => {
    for (const grey of [0.1, 0.4, 0.65])
      for (const channel of look({}, [grey, grey, grey])) expect(channel).toBeCloseTo(grey, 5);
  });

  it('stays between black and white for every film', () => {
    for (const filmSimulation of FILM_SIMULATIONS)
      for (const input of [SKIN, SKY, [0, 0, 0], [1, 1, 1], [1, 0, 0]] as Rgb[])
        for (const channel of look({ filmSimulation, highlight: 4, shadow: 4, clarity: 5 }, input)) {
          expect(channel).toBeGreaterThanOrEqual(0);
          expect(channel).toBeLessThanOrEqual(1);
        }
  });

  it('shows black and white as grey, and its monochromatic colour', () => {
    expect(spread(look({ filmSimulation: 'acros' }, SKIN))).toBeCloseTo(0, 5);
    const [r, , b] = look(
      { filmSimulation: 'acros', monochromaticColor: { warmCool: 9, magentaGreen: 0 } },
      SKIN,
    );
    expect(r).toBeGreaterThan(b);
    const sepia = look({ filmSimulation: 'sepia' }, [0.5, 0.5, 0.5]);
    expect(sepia[0]).toBeGreaterThan(sepia[2]);
  });

  it('goes the way each control says', () => {
    expect(spread(look({ color: 4 }, SKIN))).toBeGreaterThan(spread(look({}, SKIN)));
    expect(look({ colorChromeBlue: 'strong' }, SKY)[0]).toBeLessThan(look({}, SKY)[0]);
    expect(look({ colorChrome: 'weak' }, SKY)[0]).toBeGreaterThan(look({ colorChrome: 'strong' }, SKY)[0]);
    const warm = look({ whiteBalance: { mode: 'kelvin', kelvin: 8000, shiftRed: 0, shiftBlue: 0 } }, SKIN);
    expect(warm[2]).toBeLessThan(look({}, SKIN)[2]);
    expect(look({ dynamicRange: 'dr400' }, [0.95, 0.95, 0.95])[0]).toBeLessThan(0.95);
    expect(
      lookParameters({ ...structuredClone(DEFAULT_SETTINGS), dynamicRangePriority: 'strong' }).compress,
    ).toBe(0.82);
  });

  it('keeps the darkest places neutral when the shadows are lifted', () => {
    // Dark leaves: one step of green in 255. Lifted, they must not turn into red, blue or violet blotches.
    const lifted: Partial<RecipeSettings>[] = [
      { filmSimulation: 'astia', shadow: -0.5, whiteBalance: { mode: 'auto', shiftRed: 1, shiftBlue: -1 } },
      {
        filmSimulation: 'proNegStd',
        shadow: -1,
        whiteBalance: { mode: 'autoWhitePriority', shiftRed: 1, shiftBlue: -1 },
      },
      { filmSimulation: 'eterna', shadow: -2, whiteBalance: { mode: 'shade', shiftRed: 5, shiftBlue: -5 } },
      {
        filmSimulation: 'proNegStd',
        shadow: -2,
        whiteBalance: { mode: 'incandescent', shiftRed: -4, shiftBlue: 6 },
      },
    ];
    for (const change of lifted)
      for (const input of [
        [0, 0, 0],
        [0, 1, 0],
        [2, 1, 0],
        [0, 1, 3],
        [3, 4, 2],
      ]) {
        const seen = look(change, input.map((step) => step / 255) as unknown as Rgb);
        expect(spread(seen) * 255, `${change.filmSimulation!} ${String(input)}`).toBeLessThan(16);
        // They are lifted all the same.
        expect(Math.min(...seen) * 255).toBeGreaterThan(8);
      }
  });

  it('goes evenly from black into the shadows', () => {
    const settings: Partial<RecipeSettings> = {
      filmSimulation: 'eterna',
      shadow: -2,
      whiteBalance: { mode: 'shade', shiftRed: 3, shiftBlue: -3 },
    };
    let before = look(settings, [0, 0, 0]);
    for (let step = 1; step <= 80; step += 1) {
      const now = look(settings, [step / 255, step / 255, step / 255]);
      for (const channel of [0, 1, 2] as const) {
        const rise = (now[channel] - before[channel]) * 255;
        expect(rise, `${String(step)}, channel ${String(channel)}`).toBeGreaterThanOrEqual(-0.01);
        expect(rise).toBeLessThan(4);
      }
      before = now;
    }
  });

  it('warms and cools everything that is not dark as before', () => {
    const { whiteBalance } = lookParameters({
      ...structuredClone(DEFAULT_SETTINGS),
      whiteBalance: { mode: 'shade', shiftRed: 1, shiftBlue: 0 },
    });
    const grey = look({ whiteBalance: { mode: 'shade', shiftRed: 1, shiftBlue: 0 } }, [0.45, 0.45, 0.45]);
    expect(grey[0] - grey[2]).toBeCloseTo(whiteBalance[0] - whiteBalance[2], 2);
  });

  it('knows how much grain to draw', () => {
    const grain = (strength: 'off' | 'weak' | 'strong', size: 'small' | 'large') =>
      grainOf({ ...structuredClone(DEFAULT_SETTINGS), grain: { strength, size } });
    expect(grain('off', 'small').amount).toBe(0);
    expect(grain('strong', 'large').amount).toBeGreaterThan(grain('weak', 'large').amount);
    expect(grain('weak', 'large').size).toBeGreaterThan(grain('weak', 'small').size);
  });
});
