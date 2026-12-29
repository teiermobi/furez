import fc from 'fast-check';
import {
  DYNAMIC_RANGE_PRIORITIES,
  DYNAMIC_RANGES,
  EFFECT_LEVELS,
  FILM_SIMULATIONS,
  GRAIN_SIZES,
  KELVIN,
  WHITE_BALANCE_MODES,
  type RecipeSettings,
} from './recipe/schema';
import { normalizeSettings } from './recipe/recipe';

/** Any valid recipe settings, normalised. Test-only. */
export const settingsArbitrary: fc.Arbitrary<RecipeSettings> = fc
  .record({
    filmSimulation: fc.constantFrom(...FILM_SIMULATIONS),
    grain: fc.record({ strength: fc.constantFrom(...EFFECT_LEVELS), size: fc.constantFrom(...GRAIN_SIZES) }),
    colorChrome: fc.constantFrom(...EFFECT_LEVELS),
    colorChromeBlue: fc.constantFrom(...EFFECT_LEVELS),
    whiteBalance: fc.record({
      mode: fc.constantFrom(...WHITE_BALANCE_MODES),
      kelvin: fc
        .integer({ min: KELVIN.min / KELVIN.step, max: KELVIN.max / KELVIN.step })
        .map((k) => k * KELVIN.step),
      shiftRed: fc.integer({ min: -9, max: 9 }),
      shiftBlue: fc.integer({ min: -9, max: 9 }),
    }),
    dynamicRange: fc.constantFrom(...DYNAMIC_RANGES),
    dynamicRangePriority: fc.constantFrom(...DYNAMIC_RANGE_PRIORITIES),
    highlight: fc.integer({ min: -4, max: 8 }).map((n) => n / 2),
    shadow: fc.integer({ min: -4, max: 8 }).map((n) => n / 2),
    color: fc.integer({ min: -4, max: 4 }),
    sharpness: fc.integer({ min: -4, max: 4 }),
    noiseReduction: fc.integer({ min: -4, max: 4 }),
    clarity: fc.integer({ min: -5, max: 5 }),
    monochromaticColor: fc.record({
      warmCool: fc.integer({ min: -18, max: 18 }),
      magentaGreen: fc.integer({ min: -18, max: 18 }),
    }),
  })
  .map(normalizeSettings);

/** A synthetic X-E5 settings file: header, model, serial, deterministic body, valid additive checksum. */
export function syntheticSettingsFile(model = 'X-E5', size = 70_524): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode('FUJIFILM'), 0);
  bytes.set(new TextEncoder().encode(model), 0x14);
  bytes.set(new TextEncoder().encode('12345678ABCD'), 0x34);
  for (let offset = 0x200; offset < size; offset++) bytes[offset] = (offset * 31) % 7;
  let sum = 0;
  for (let offset = 0x122; offset < size; offset++) sum += bytes[offset] ?? 0;
  bytes[0x120] = sum & 0xff;
  bytes[0x121] = (sum >> 8) & 0xff;
  return bytes;
}

export const fixedClock = { now: () => new Date('2026-12-11T10:00:00.000Z') };
export const fixedIds = { uuid: () => '6f1c1a9e-3b7d-4b8e-9a52-2f1e5d0c7a11' };
