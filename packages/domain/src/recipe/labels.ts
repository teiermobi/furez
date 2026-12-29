import type { SettingsPath } from './recipe';
import {
  isMonochrome,
  type DynamicRange,
  type DynamicRangePriority,
  type Effect,
  type FilmSimulation,
  type RecipeSettings,
  type WhiteBalanceMode,
} from './schema';

/** Film simulation names as Fujifilm prints them. */
export const FILM_NAMES: Readonly<Record<FilmSimulation, string>> = {
  provia: 'Provia',
  velvia: 'Velvia',
  astia: 'Astia',
  classicChrome: 'Classic Chrome',
  realaAce: 'Reala Ace',
  proNegHi: 'Pro Neg. Hi',
  proNegStd: 'Pro Neg. Std',
  classicNeg: 'Classic Neg.',
  nostalgicNeg: 'Nostalgic Neg.',
  eterna: 'Eterna',
  eternaBleachBypass: 'Eterna Bleach Bypass',
  acros: 'Acros',
  acrosYe: 'Acros + Ye',
  acrosR: 'Acros + R',
  acrosG: 'Acros + G',
  monochrome: 'Monochrom',
  monochromeYe: 'Monochrom + Ye',
  monochromeR: 'Monochrom + R',
  monochromeG: 'Monochrom + G',
  sepia: 'Sepia',
};

export const EFFECT_NAMES: Readonly<Record<Effect, string>> = {
  off: 'Aus',
  weak: 'Schwach',
  strong: 'Stark',
};

export const WHITE_BALANCE_NAMES: Readonly<Record<WhiteBalanceMode, string>> = {
  auto: 'Auto',
  autoWhitePriority: 'Auto Weiß-Priorität',
  autoAmbiencePriority: 'Auto Stimmungs-Priorität',
  daylight: 'Tageslicht',
  shade: 'Schatten',
  fluorescent1: 'Leuchtstoff 1',
  fluorescent2: 'Leuchtstoff 2',
  fluorescent3: 'Leuchtstoff 3',
  incandescent: 'Glühlampe',
  underwater: 'Unterwasser',
  kelvin: 'Farbtemperatur',
  custom1: 'Eigener WA 1',
  custom2: 'Eigener WA 2',
  custom3: 'Eigener WA 3',
};

export const DYNAMIC_RANGE_NAMES: Readonly<Record<DynamicRange, string>> = {
  auto: 'Auto',
  dr100: 'DR100',
  dr200: 'DR200',
  dr400: 'DR400',
};

export const DR_PRIORITY_NAMES: Readonly<Record<DynamicRangePriority, string>> = {
  off: 'Aus',
  auto: 'Auto',
  weak: 'Schwach',
  strong: 'Stark',
};

export const SETTING_NAMES: Readonly<Record<SettingsPath, string>> = {
  filmSimulation: 'Filmsimulation',
  'grain.strength': 'Körnung',
  'grain.size': 'Korngröße',
  colorChrome: 'Color Chrome',
  colorChromeBlue: 'Color Chrome FX Blau',
  'whiteBalance.mode': 'Weißabgleich',
  'whiteBalance.kelvin': 'Farbtemperatur',
  'whiteBalance.shiftRed': 'WB-Shift Rot',
  'whiteBalance.shiftBlue': 'WB-Shift Blau',
  dynamicRange: 'Dynamikbereich',
  dynamicRangePriority: 'D-Range-Priorität',
  highlight: 'Lichter',
  shadow: 'Schatten',
  color: 'Farbe',
  sharpness: 'Schärfe',
  noiseReduction: 'Rauschunterdrückung',
  clarity: 'Klarheit',
  'monochromaticColor.warmCool': 'Monochrom WC',
  'monochromaticColor.magentaGreen': 'Monochrom MG',
};

/** The words and the number format of one language. */
export interface Labels {
  /** For numbers, e.g. "en-GB". */
  readonly locale: string;
  readonly values: {
    readonly films: Readonly<Record<FilmSimulation, string>>;
    readonly effects: Readonly<Record<Effect, string>>;
    readonly grainSizes: Readonly<Record<RecipeSettings['grain']['size'], string>>;
    readonly whiteBalance: Readonly<Record<WhiteBalanceMode, string>>;
    readonly dynamicRange: Readonly<Record<DynamicRange, string>>;
    readonly priority: Readonly<Record<DynamicRangePriority, string>>;
    readonly settings: Readonly<Record<SettingsPath, string>>;
  };
}

/** What every function below speaks unless it is given other labels. */
const GERMAN: Labels = {
  locale: 'de-DE',
  values: {
    films: FILM_NAMES,
    effects: EFFECT_NAMES,
    grainSizes: { small: 'Klein', large: 'Groß' },
    whiteBalance: WHITE_BALANCE_NAMES,
    dynamicRange: DYNAMIC_RANGE_NAMES,
    priority: DR_PRIORITY_NAMES,
    settings: SETTING_NAMES,
  },
};

/** "+1,5", "−2", "0": a real minus sign and the decimal mark of the language. */
export function formatSigned(value: number, { locale }: Pick<Labels, 'locale'> = GERMAN): string {
  const magnitude = Math.abs(value).toLocaleString(locale, { maximumFractionDigits: 1 });
  if (value > 0) return `+${magnitude}`;
  if (value < 0) return `−${magnitude}`;
  return '0';
}

export function formatKelvin(kelvin: number, { locale }: Pick<Labels, 'locale'> = GERMAN): string {
  return `${kelvin.toLocaleString(locale)} K`;
}

export function formatGrain(grain: RecipeSettings['grain'], { values }: Labels = GERMAN): string {
  if (grain.strength === 'off') return values.effects.off;
  return `${values.effects[grain.strength]}, ${values.grainSizes[grain.size].toLowerCase()}`;
}

export function formatWhiteBalance(wb: RecipeSettings['whiteBalance'], labels: Labels = GERMAN): string {
  const mode =
    wb.mode === 'kelvin' && wb.kelvin !== undefined
      ? formatKelvin(wb.kelvin, labels)
      : labels.values.whiteBalance[wb.mode];
  return `${mode}, R ${formatSigned(wb.shiftRed, labels)} · B ${formatSigned(wb.shiftBlue, labels)}`;
}

export interface SettingRow {
  path: SettingsPath;
  label: string;
  value: string;
}

/** The rows a person reads, in the order the camera menu shows them; fields that do not apply are left out. */
export function describeSettings(settings: RecipeSettings, labels: Labels = GERMAN): SettingRow[] {
  const { values } = labels;
  const signed = (value: number) => formatSigned(value, labels);
  const row = (path: SettingsPath, value: string): SettingRow => ({
    path,
    label: values.settings[path],
    value,
  });
  const mono = isMonochrome(settings.filmSimulation);
  const priority = settings.dynamicRangePriority !== 'off';
  const rows: (SettingRow | false)[] = [
    row('filmSimulation', values.films[settings.filmSimulation]),
    priority
      ? row('dynamicRangePriority', values.priority[settings.dynamicRangePriority])
      : row('dynamicRange', values.dynamicRange[settings.dynamicRange]),
    row('grain.strength', formatGrain(settings.grain, labels)),
    !mono && row('colorChrome', values.effects[settings.colorChrome]),
    !mono && row('colorChromeBlue', values.effects[settings.colorChromeBlue]),
    row('whiteBalance.mode', formatWhiteBalance(settings.whiteBalance, labels)),
    !priority && row('highlight', signed(settings.highlight)),
    !priority && row('shadow', signed(settings.shadow)),
    !mono && row('color', signed(settings.color)),
    mono &&
      settings.filmSimulation !== 'sepia' &&
      row(
        'monochromaticColor.warmCool',
        `WC ${signed(settings.monochromaticColor.warmCool)} · MG ${signed(settings.monochromaticColor.magentaGreen)}`,
      ),
    row('sharpness', signed(settings.sharpness)),
    row('noiseReduction', signed(settings.noiseReduction)),
    row('clarity', signed(settings.clarity)),
  ];
  return rows.filter((entry): entry is SettingRow => entry !== false);
}
