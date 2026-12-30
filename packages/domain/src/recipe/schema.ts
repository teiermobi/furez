import { z } from 'zod';

/**
 * The recipe: the one truth for storage, import, export and IPC. Camera raw values never appear here; the codecs
 * in `../codec` translate them.
 */

export const FILM_SIMULATIONS = [
  'provia',
  'velvia',
  'astia',
  'classicChrome',
  'realaAce',
  'proNegHi',
  'proNegStd',
  'classicNeg',
  'nostalgicNeg',
  'eterna',
  'eternaBleachBypass',
  'acros',
  'acrosYe',
  'acrosR',
  'acrosG',
  'monochrome',
  'monochromeYe',
  'monochromeR',
  'monochromeG',
  'sepia',
] as const;
export const filmSimulationSchema = z.enum(FILM_SIMULATIONS);
export type FilmSimulation = z.infer<typeof filmSimulationSchema>;

const MONOCHROME_FILMS: ReadonlySet<FilmSimulation> = new Set([
  'acros',
  'acrosYe',
  'acrosR',
  'acrosG',
  'monochrome',
  'monochromeYe',
  'monochromeR',
  'monochromeG',
  'sepia',
]);

/** Black-and-white films: colour and Color Chrome do not apply, Monochromatic Color does (except Sepia). */
export function isMonochrome(film: FilmSimulation): boolean {
  return MONOCHROME_FILMS.has(film);
}

/** Films that accept Monochromatic Color (WC/MG). */
export function acceptsMonochromaticColor(film: FilmSimulation): boolean {
  return isMonochrome(film) && film !== 'sepia';
}

export const EFFECT_LEVELS = ['off', 'weak', 'strong'] as const;
export const effectSchema = z.enum(EFFECT_LEVELS);
export type Effect = z.infer<typeof effectSchema>;

export const GRAIN_SIZES = ['small', 'large'] as const;
export const grainSchema = z.object({
  strength: effectSchema,
  size: z.enum(GRAIN_SIZES),
});
export type Grain = z.infer<typeof grainSchema>;

export const WHITE_BALANCE_MODES = [
  'auto',
  'autoWhitePriority',
  'autoAmbiencePriority',
  'daylight',
  'shade',
  'fluorescent1',
  'fluorescent2',
  'fluorescent3',
  'incandescent',
  'underwater',
  'kelvin',
  'custom1',
  'custom2',
  'custom3',
] as const;
export const whiteBalanceModeSchema = z.enum(WHITE_BALANCE_MODES);
export type WhiteBalanceMode = z.infer<typeof whiteBalanceModeSchema>;

export const KELVIN = { min: 2500, max: 10000, step: 10 } as const;

function intRange(min: number, max: number) {
  return z.number().int().min(min).max(max);
}

/** Highlight and shadow tone: −2 … +4 in half steps (X-Processor 5). */
function halfSteps(min: number, max: number) {
  return z
    .number()
    .min(min)
    .max(max)
    .refine((value) => Number.isInteger(value * 2), { error: 'nur ganze oder halbe Stufen' });
}

export const RANGES = {
  tone: { min: -2, max: 4, step: 0.5 },
  color: { min: -4, max: 4, step: 1 },
  sharpness: { min: -4, max: 4, step: 1 },
  noiseReduction: { min: -4, max: 4, step: 1 },
  clarity: { min: -5, max: 5, step: 1 },
  whiteBalanceShift: { min: -9, max: 9, step: 1 },
  // The X-E5 goes to ±18 (measured: +10 accepted, neutral stored as 18).
  monochromaticColor: { min: -18, max: 18, step: 1 },
} as const;

export const whiteBalanceSchema = z
  .object({
    mode: whiteBalanceModeSchema,
    kelvin: z.number().int().min(KELVIN.min).max(KELVIN.max).multipleOf(KELVIN.step).optional(),
    shiftRed: intRange(RANGES.whiteBalanceShift.min, RANGES.whiteBalanceShift.max),
    shiftBlue: intRange(RANGES.whiteBalanceShift.min, RANGES.whiteBalanceShift.max),
  })
  .refine((wb) => wb.mode !== 'kelvin' || wb.kelvin !== undefined, {
    error: 'Kelvin-Weißabgleich braucht eine Farbtemperatur',
    path: ['kelvin'],
  });
export type WhiteBalance = z.infer<typeof whiteBalanceSchema>;

export const DYNAMIC_RANGES = ['auto', 'dr100', 'dr200', 'dr400'] as const;
export const dynamicRangeSchema = z.enum(DYNAMIC_RANGES);
export type DynamicRange = z.infer<typeof dynamicRangeSchema>;

export const DYNAMIC_RANGE_PRIORITIES = ['off', 'auto', 'weak', 'strong'] as const;
export const dynamicRangePrioritySchema = z.enum(DYNAMIC_RANGE_PRIORITIES);
export type DynamicRangePriority = z.infer<typeof dynamicRangePrioritySchema>;

/** Everything a camera slot stores of a recipe. */
export const recipeSettingsSchema = z.object({
  filmSimulation: filmSimulationSchema,
  grain: grainSchema,
  colorChrome: effectSchema,
  colorChromeBlue: effectSchema,
  whiteBalance: whiteBalanceSchema,
  dynamicRange: dynamicRangeSchema,
  dynamicRangePriority: dynamicRangePrioritySchema,
  highlight: halfSteps(RANGES.tone.min, RANGES.tone.max),
  shadow: halfSteps(RANGES.tone.min, RANGES.tone.max),
  color: intRange(RANGES.color.min, RANGES.color.max),
  sharpness: intRange(RANGES.sharpness.min, RANGES.sharpness.max),
  noiseReduction: intRange(RANGES.noiseReduction.min, RANGES.noiseReduction.max),
  clarity: intRange(RANGES.clarity.min, RANGES.clarity.max),
  monochromaticColor: z.object({
    warmCool: intRange(RANGES.monochromaticColor.min, RANGES.monochromaticColor.max),
    magentaGreen: intRange(RANGES.monochromaticColor.min, RANGES.monochromaticColor.max),
  }),
});
export type RecipeSettings = z.infer<typeof recipeSettingsSchema>;

/** Shooting advice that travels with a recipe but is never written to the camera. */
export const adviceSchema = z.object({
  iso: z.string().max(60).optional(),
  exposureCompensation: z.string().max(60).optional(),
  lens: z.string().max(120).optional(),
});
export type Advice = z.infer<typeof adviceSchema>;

export const RECIPE_SOURCES = [
  'manual',
  'fujirecipe',
  'ofr',
  'text',
  'exif',
  'camera',
  'look',
  'claude',
  'collection',
] as const;
export const recipeSourceSchema = z.object({
  kind: z.enum(RECIPE_SOURCES),
  detail: z.string().max(400).optional(),
  url: z.url().optional(),
  attribution: z.string().max(120).optional(),
});
export type RecipeSource = z.infer<typeof recipeSourceSchema>;

export const RECIPE_SCHEMA_VERSION = 1;

/** A sample photo: stored next to the recipe, referenced by file name. */
export const samplePhotoSchema = z.object({
  file: z.string().min(1).max(200),
  caption: z.string().max(200).optional(),
});

export const recipeSchema = z.object({
  schemaVersion: z.literal(RECIPE_SCHEMA_VERSION),
  id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  notes: z.string().max(4000),
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  settings: recipeSettingsSchema,
  advice: adviceSchema,
  source: recipeSourceSchema,
  photos: z.array(samplePhotoSchema).max(24),
  favorite: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Recipe = z.infer<typeof recipeSchema>;
