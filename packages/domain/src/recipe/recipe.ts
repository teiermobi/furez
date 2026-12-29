import {
  acceptsMonochromaticColor,
  isMonochrome,
  RECIPE_SCHEMA_VERSION,
  type Recipe,
  type RecipeSettings,
  type RecipeSource,
} from './schema';

/** Neutral starting point: the camera's factory defaults for a Provia slot. */
export const DEFAULT_SETTINGS: RecipeSettings = {
  filmSimulation: 'provia',
  grain: { strength: 'off', size: 'small' },
  colorChrome: 'off',
  colorChromeBlue: 'off',
  whiteBalance: { mode: 'auto', shiftRed: 0, shiftBlue: 0 },
  dynamicRange: 'dr100',
  dynamicRangePriority: 'off',
  highlight: 0,
  shadow: 0,
  color: 0,
  sharpness: 0,
  noiseReduction: 0,
  clarity: 0,
  monochromaticColor: { warmCool: 0, magentaGreen: 0 },
};

export interface NewRecipe {
  name: string;
  settings?: RecipeSettings;
  source?: RecipeSource;
  notes?: string;
  tags?: string[];
  advice?: Recipe['advice'];
}

export interface Clock {
  now(): Date;
}

export interface IdSource {
  uuid(): string;
}

export function createRecipe(input: NewRecipe, clock: Clock, ids: IdSource): Recipe {
  const now = clock.now().toISOString();
  return {
    schemaVersion: RECIPE_SCHEMA_VERSION,
    id: ids.uuid(),
    name: input.name.trim(),
    notes: input.notes ?? '',
    tags: input.tags ?? [],
    settings: normalizeSettings(input.settings ?? DEFAULT_SETTINGS),
    advice: input.advice ?? {},
    source: input.source ?? { kind: 'manual' },
    photos: [],
    favorite: false,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Puts fields that do not apply into their neutral state, so two recipes that look the same on the camera compare
 * equal: colour and Color Chrome for black-and-white films, Monochromatic Color for colour films, Kelvin outside
 * Kelvin mode, grain size when grain is off, DR and tones while D-Range Priority decides them.
 */
export function normalizeSettings(settings: RecipeSettings): RecipeSettings {
  const mono = isMonochrome(settings.filmSimulation);
  const priority = settings.dynamicRangePriority !== 'off';
  const { kelvin, ...whiteBalanceWithoutKelvin } = settings.whiteBalance;
  return {
    ...settings,
    grain: settings.grain.strength === 'off' ? { strength: 'off', size: 'small' } : settings.grain,
    colorChrome: mono ? 'off' : settings.colorChrome,
    colorChromeBlue: mono ? 'off' : settings.colorChromeBlue,
    color: mono ? 0 : settings.color,
    whiteBalance:
      settings.whiteBalance.mode === 'kelvin' && kelvin !== undefined
        ? { ...whiteBalanceWithoutKelvin, kelvin }
        : whiteBalanceWithoutKelvin,
    dynamicRange: priority ? 'auto' : settings.dynamicRange,
    highlight: priority ? 0 : settings.highlight,
    shadow: priority ? 0 : settings.shadow,
    monochromaticColor: acceptsMonochromaticColor(settings.filmSimulation)
      ? settings.monochromaticColor
      : { warmCool: 0, magentaGreen: 0 },
  };
}

export type SettingsPath =
  | 'filmSimulation'
  | 'grain.strength'
  | 'grain.size'
  | 'colorChrome'
  | 'colorChromeBlue'
  | 'whiteBalance.mode'
  | 'whiteBalance.kelvin'
  | 'whiteBalance.shiftRed'
  | 'whiteBalance.shiftBlue'
  | 'dynamicRange'
  | 'dynamicRangePriority'
  | 'highlight'
  | 'shadow'
  | 'color'
  | 'sharpness'
  | 'noiseReduction'
  | 'clarity'
  | 'monochromaticColor.warmCool'
  | 'monochromaticColor.magentaGreen';

export type SettingValue = string | number | undefined;

export function readSetting(settings: RecipeSettings, path: SettingsPath): SettingValue {
  switch (path) {
    case 'grain.strength':
      return settings.grain.strength;
    case 'grain.size':
      return settings.grain.size;
    case 'whiteBalance.mode':
      return settings.whiteBalance.mode;
    case 'whiteBalance.kelvin':
      return settings.whiteBalance.kelvin;
    case 'whiteBalance.shiftRed':
      return settings.whiteBalance.shiftRed;
    case 'whiteBalance.shiftBlue':
      return settings.whiteBalance.shiftBlue;
    case 'monochromaticColor.warmCool':
      return settings.monochromaticColor.warmCool;
    case 'monochromaticColor.magentaGreen':
      return settings.monochromaticColor.magentaGreen;
    default:
      return settings[path];
  }
}

export const SETTINGS_PATHS: readonly SettingsPath[] = [
  'filmSimulation',
  'dynamicRangePriority',
  'dynamicRange',
  'grain.strength',
  'grain.size',
  'colorChrome',
  'colorChromeBlue',
  'whiteBalance.mode',
  'whiteBalance.kelvin',
  'whiteBalance.shiftRed',
  'whiteBalance.shiftBlue',
  'highlight',
  'shadow',
  'color',
  'sharpness',
  'noiseReduction',
  'clarity',
  'monochromaticColor.warmCool',
  'monochromaticColor.magentaGreen',
];

export interface SettingChange {
  path: SettingsPath;
  before: SettingValue;
  after: SettingValue;
}

/** Every field that differs after normalising both sides: what a write will change on the camera. */
export function diffSettings(before: RecipeSettings, after: RecipeSettings): SettingChange[] {
  const a = normalizeSettings(before);
  const b = normalizeSettings(after);
  return SETTINGS_PATHS.flatMap((path) => {
    const from = readSetting(a, path);
    const to = readSetting(b, path);
    return from === to ? [] : [{ path, before: from, after: to }];
  });
}

export function sameSettings(a: RecipeSettings, b: RecipeSettings): boolean {
  return diffSettings(a, b).length === 0;
}
