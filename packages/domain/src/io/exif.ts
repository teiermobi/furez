import { DEFAULT_SETTINGS, normalizeSettings } from '../recipe/recipe';
import {
  isMonochrome,
  KELVIN,
  type Effect,
  type FilmSimulation,
  type RecipeSettings,
} from '../recipe/schema';
import type { Issue } from '../result';
import { parseNumber } from './text';

/**
 * Fujifilm JPEG/RAF MakerNotes (as exiftool prints them) → the recipe the photo was taken with.
 * Tag names and value spellings: exiftool FujiFilm.pm; mapping facts as used by vekaev/fuji-recipes ExifImport.swift
 * (MIT). Monochrome simulations are stored in the Saturation tag, colour ones in FilmMode.
 */
export const EXIF_RECIPE_TAGS = [
  'Make',
  'Model',
  'FilmMode',
  'Saturation',
  'GrainEffectRoughness',
  'GrainEffectSize',
  'ColorChromeEffect',
  'ColorChromeFXBlue',
  'WhiteBalance',
  'WhiteBalanceFineTune',
  'ColorTemperature',
  'DynamicRangeSetting',
  'DevelopmentDynamicRange',
  'DRangePriority',
  'DRangePriorityAuto',
  'DRangePriorityFixed',
  'HighlightTone',
  'ShadowTone',
  'Sharpness',
  'NoiseReduction',
  'Clarity',
  'BWAdjustment',
  'BWMagentaGreen',
  'ISO',
  'ExposureCompensation',
  'LensModel',
  'DateTimeOriginal',
] as const;

export type ExifTags = Readonly<Partial<Record<string, unknown>>>;

const COLOR_FILMS: readonly [RegExp, FilmSimulation][] = [
  [/bleach/, 'eternaBleachBypass'],
  [/eterna/, 'eterna'],
  [/classic chrome/, 'classicChrome'],
  [/classic neg/, 'classicNeg'],
  [/nostalgic/, 'nostalgicNeg'],
  [/reala/, 'realaAce'],
  [/pro neg\.? hi/, 'proNegHi'],
  [/pro neg\.? (std|standard)/, 'proNegStd'],
  [/velvia/, 'velvia'],
  [/astia/, 'astia'],
  [/provia|standard/, 'provia'],
];

const MONO_FILMS: readonly [RegExp, FilmSimulation][] = [
  [/acros red/, 'acrosR'],
  [/acros yellow/, 'acrosYe'],
  [/acros green/, 'acrosG'],
  [/acros/, 'acros'],
  [/sepia/, 'sepia'],
  [/b&w red/, 'monochromeR'],
  [/b&w yellow/, 'monochromeYe'],
  [/b&w green/, 'monochromeG'],
  [/b&w/, 'monochrome'],
];

const SHARPNESS_WORDS: Readonly<Record<string, number>> = {
  softest: -4,
  'very soft': -3,
  soft: -2,
  'medium soft': -1,
  normal: 0,
  'medium hard': 1,
  hard: 2,
  'very hard': 3,
  hardest: 4,
};

/** WhiteBalanceFineTune is stored in steps of 20 per camera click ("Red +40, Blue -60" = R +2, B −3). */
const FINE_TUNE_STEP = 20;

export interface ExifRecipe {
  settings: RecipeSettings;
  advice: { iso?: string; exposureCompensation?: string; lens?: string };
  camera?: string;
  takenAt?: string;
  issues: Issue[];
}

/** Undefined when the file carries no Fujifilm recipe (another brand, or an edited/converted JPEG). */
export function recipeFromExif(tags: ExifTags): ExifRecipe | undefined {
  const text = (key: string): string => {
    const value = tags[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value).toLowerCase().trim() : '';
  };
  const num = (key: string): number | undefined => {
    const value = tags[key];
    return typeof value === 'number' ? value : parseNumber(text(key));
  };

  if (!text('Make').includes('fujifilm') && text('FilmMode') === '' && text('GrainEffectRoughness') === '')
    return undefined;
  const film =
    MONO_FILMS.find(([pattern]) => pattern.test(text('Saturation')))?.[1] ??
    COLOR_FILMS.find(([pattern]) => pattern.test(text('FilmMode')))?.[1];
  if (!film || text('GrainEffectRoughness') === '') return undefined;

  const issues: Issue[] = [];
  const settings: RecipeSettings = structuredClone(DEFAULT_SETTINGS);
  settings.filmSimulation = film;

  const level = (key: string): Effect => {
    const value = text(key);
    if (value === '' || value.startsWith('off')) return 'off';
    if (value.startsWith('weak')) return 'weak';
    if (value.startsWith('strong')) return 'strong';
    issues.push({ where: key, message: 'unbekannter Wert', found: value });
    return 'off';
  };
  settings.grain = {
    strength: level('GrainEffectRoughness'),
    size: text('GrainEffectSize').startsWith('large') ? 'large' : 'small',
  };
  settings.colorChrome = level('ColorChromeEffect');
  settings.colorChromeBlue = level('ColorChromeFXBlue');

  const wb = text('WhiteBalance');
  if (/kelvin|color temperature/.test(wb)) {
    const kelvin = num('ColorTemperature');
    if (kelvin !== undefined && kelvin >= KELVIN.min && kelvin <= KELVIN.max) {
      settings.whiteBalance = {
        mode: 'kelvin',
        kelvin: Math.round(kelvin / KELVIN.step) * KELVIN.step,
        shiftRed: 0,
        shiftBlue: 0,
      };
    } else {
      issues.push({
        where: 'ColorTemperature',
        message: 'Farbtemperatur fehlt oder ungültig',
        found: text('ColorTemperature'),
      });
    }
  } else {
    settings.whiteBalance.mode = whiteBalanceMode(wb);
  }
  const fineTune = /red\s*([+-]?\d+).*blue\s*([+-]?\d+)/.exec(text('WhiteBalanceFineTune'));
  if (fineTune) {
    settings.whiteBalance.shiftRed = Math.round(Number(fineTune[1]) / FINE_TUNE_STEP);
    settings.whiteBalance.shiftBlue = Math.round(Number(fineTune[2]) / FINE_TUNE_STEP);
  }

  const priority = text('DRangePriority');
  if (priority && priority !== 'off' && priority !== 'n/a') {
    if (priority === 'auto') settings.dynamicRangePriority = 'auto';
    else settings.dynamicRangePriority = text('DRangePriorityFixed').startsWith('weak') ? 'weak' : 'strong';
  }
  if (text('DynamicRangeSetting') === 'auto') settings.dynamicRange = 'auto';
  else {
    const dr = num('DevelopmentDynamicRange');
    settings.dynamicRange = dr === 400 ? 'dr400' : dr === 200 ? 'dr200' : 'dr100';
  }

  settings.highlight = num('HighlightTone') ?? 0;
  settings.shadow = num('ShadowTone') ?? 0;
  if (isMonochrome(film)) {
    settings.monochromaticColor = {
      warmCool: num('BWAdjustment') ?? 0,
      magentaGreen: num('BWMagentaGreen') ?? 0,
    };
  } else {
    settings.color = num('Saturation') ?? 0;
  }
  const sharpness = text('Sharpness');
  settings.sharpness = SHARPNESS_WORDS[sharpness] ?? num('Sharpness') ?? 0;
  settings.noiseReduction = num('NoiseReduction') ?? 0;
  settings.clarity = num('Clarity') ?? 0;

  const result: ExifRecipe = { settings: normalizeSettings(settings), advice: {}, issues };
  const iso = num('ISO');
  if (iso !== undefined) result.advice.iso = `ISO ${iso}`;
  const ev = text('ExposureCompensation');
  if (ev) result.advice.exposureCompensation = ev;
  const lens = tags.LensModel;
  if (typeof lens === 'string' && lens) result.advice.lens = lens;
  const model = tags.Model;
  if (typeof model === 'string') result.camera = model;
  const taken = tags.DateTimeOriginal;
  if (typeof taken === 'string') result.takenAt = taken;
  return result;
}

function whiteBalanceMode(text: string): RecipeSettings['whiteBalance']['mode'] {
  if (text.includes('white priority')) return 'autoWhitePriority';
  if (/ambiance|ambience/.test(text)) return 'autoAmbiencePriority';
  if (/daylight fluorescent|fluorescent 1/.test(text)) return 'fluorescent1';
  if (/day white fluorescent|fluorescent 2/.test(text)) return 'fluorescent2';
  if (/white fluorescent|fluorescent 3/.test(text)) return 'fluorescent3';
  if (/daylight|fine/.test(text)) return 'daylight';
  if (/shade|cloudy/.test(text)) return 'shade';
  if (/incandescent|tungsten/.test(text)) return 'incandescent';
  if (text.includes('underwater')) return 'underwater';
  if (/custom\s*2/.test(text)) return 'custom2';
  if (/custom\s*3/.test(text)) return 'custom3';
  if (text.includes('custom')) return 'custom1';
  return 'auto';
}
