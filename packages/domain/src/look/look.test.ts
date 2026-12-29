import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { combineLooks, measureLook, recipeFromLook, type LookStats } from './look';
import { isMonochrome, recipeSettingsSchema } from '../recipe/schema';

const SIZE = 64;

/** An RGBA image from a function of the normalised position (0…1, 0…1) → [r, g, b] in 0…255. */
function image(paint: (x: number, y: number) => readonly [number, number, number]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b] = paint(x / (SIZE - 1), y / (SIZE - 1));
      const index = (y * SIZE + x) * 4;
      pixels.set([r, g, b, 255], index);
    }
  }
  return pixels;
}

const look = (paint: (x: number, y: number) => readonly [number, number, number]): LookStats =>
  measureLook(image(paint), SIZE, SIZE);

describe('measureLook', () => {
  it('measures a neutral grey ramp', () => {
    const stats = look((x) => [x * 255, x * 255, x * 255]);
    expect(stats.meanChroma).toBe(0);
    expect(stats.p02).toBeLessThan(0.05);
    expect(stats.p98).toBeGreaterThan(0.95);
    expect(stats.meanLuma).toBeCloseTo(0.5, 1);
    expect(stats.warmth).toBe(0);
    expect(stats.samples).toBe(1);
  });

  it('measures warmth, tint and blue', () => {
    expect(look(() => [200, 140, 100]).warmth).toBeGreaterThan(0.3);
    expect(look(() => [100, 140, 200]).warmth).toBeLessThan(-0.3);
    expect(look(() => [120, 170, 120]).tint).toBeGreaterThan(0.1);
    expect(look(() => [30, 90, 230]).blueShare).toBe(1);
  });

  it('skips transparent pixels and copes with an empty image', () => {
    const empty = measureLook(new Uint8ClampedArray(16), 2, 2);
    expect(empty.samples).toBe(0);
    expect(empty.meanLuma).toBe(0);
  });
});

describe('combineLooks', () => {
  it('averages images and ignores empty ones', () => {
    const dark = look(() => [40, 40, 40]);
    const bright = look(() => [220, 220, 220]);
    const empty = measureLook(new Uint8ClampedArray(16), 2, 2);
    const combined = combineLooks([dark, bright, empty]);
    expect(combined?.samples).toBe(2);
    expect(combined?.meanLuma).toBeCloseTo((dark.meanLuma + bright.meanLuma) / 2);
    expect(combineLooks([empty])).toBeUndefined();
  });
});

describe('recipeFromLook', () => {
  it('turns a black and white photo into an Acros recipe', () => {
    const suggestion = recipeFromLook(
      look((x, y) => [((x + y) / 2) ** 1.4 * 255, ((x + y) / 2) ** 1.4 * 255, ((x + y) / 2) ** 1.4 * 255]),
    );
    expect(isMonochrome(suggestion.settings.filmSimulation)).toBe(true);
    expect(suggestion.settings.filmSimulation).not.toBe('sepia');
    expect(suggestion.reasons[0]).toContain('Schwarzweiß');
  });

  it('turns a warm toned black and white photo into Sepia', () => {
    const suggestion = recipeFromLook({ ...look((x) => [x * 255, x * 255, x * 255]), warmth: 0.09 });
    expect(suggestion.settings.filmSimulation).toBe('sepia');
  });

  it('picks a saturated film for vivid, contrasty colour', () => {
    const suggestion = recipeFromLook(
      look((x, y) => (y < 0.5 ? [255 * x, 30, 255 * (1 - x)] : [20, 220 * x, 40])),
    );
    expect(['velvia', 'astia', 'provia']).toContain(suggestion.settings.filmSimulation);
    expect(suggestion.settings.colorChrome).toBe('strong');
  });

  it('picks a muted film and softer shadows for a faded, low contrast look', () => {
    const suggestion = recipeFromLook(look((x) => [110 + x * 80, 120 + x * 60, 115 + x * 30]));
    expect(['eterna', 'proNegStd', 'classicChrome', 'eternaBleachBypass']).toContain(
      suggestion.settings.filmSimulation,
    );
    expect(suggestion.settings.shadow).toBeLessThan(0);
    expect(suggestion.settings.dynamicRange).toBe('dr400');
  });

  it('shifts white balance towards a warm cast', () => {
    const suggestion = recipeFromLook(look((x) => [80 + x * 170, 60 + x * 140, 40 + x * 100]));
    expect(suggestion.settings.whiteBalance.shiftRed).toBeGreaterThan(0);
    expect(suggestion.settings.whiteBalance.shiftBlue).toBeLessThan(0);
  });

  it('recommends exposure for very bright or dark looks', () => {
    expect(recipeFromLook(look(() => [210, 210, 205])).advice.exposureCompensation).toMatch(/^\+/);
    expect(recipeFromLook(look(() => [40, 45, 50])).advice.exposureCompensation).toMatch(/^−/);
  });

  it('always yields settings the camera accepts', () => {
    const unit = fc.double({ min: 0, max: 1, noNaN: true });
    const signedUnit = fc.double({ min: -1, max: 1, noNaN: true });
    fc.assert(
      fc.property(
        fc.record({
          meanLuma: unit,
          p02: unit,
          p50: unit,
          p98: unit,
          shadowShare: unit,
          highlightShare: unit,
          meanChroma: unit,
          p90Chroma: unit,
          warmth: signedUnit,
          tint: signedUnit,
          splitTone: signedUnit,
          texture: unit,
          blueShare: unit,
          samples: fc.constant(1),
        }),
        (stats) => {
          const suggestion = recipeFromLook(stats);
          expect(recipeSettingsSchema.safeParse(suggestion.settings).success).toBe(true);
          expect(suggestion.reasons.length).toBeGreaterThan(0);
        },
      ),
    );
  });
});
