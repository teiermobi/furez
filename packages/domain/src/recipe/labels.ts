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

/** "+1,5", "−2", "0": a real minus sign and a German decimal comma. */
export function formatSigned(value: number): string {
  const magnitude = Math.abs(value).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  if (value > 0) return `+${magnitude}`;
  if (value < 0) return `−${magnitude}`;
  return '0';
}

export function formatKelvin(kelvin: number): string {
  return `${kelvin.toLocaleString('de-DE')} K`;
}

export function formatGrain(grain: RecipeSettings['grain']): string {
  if (grain.strength === 'off') return EFFECT_NAMES.off;
  return `${EFFECT_NAMES[grain.strength]}, ${grain.size === 'small' ? 'klein' : 'groß'}`;
}

export function formatWhiteBalance(wb: RecipeSettings['whiteBalance']): string {
  const mode =
    wb.mode === 'kelvin' && wb.kelvin !== undefined ? formatKelvin(wb.kelvin) : WHITE_BALANCE_NAMES[wb.mode];
  return `${mode}, R ${formatSigned(wb.shiftRed)} · B ${formatSigned(wb.shiftBlue)}`;
}

export interface SettingRow {
  path: SettingsPath;
  label: string;
  value: string;
}

/** The rows a person reads, in the order the camera menu shows them; fields that do not apply are left out. */
export function describeSettings(settings: RecipeSettings): SettingRow[] {
  const mono = isMonochrome(settings.filmSimulation);
  const priority = settings.dynamicRangePriority !== 'off';
  const rows: (SettingRow | false)[] = [
    row('filmSimulation', FILM_NAMES[settings.filmSimulation]),
    priority
      ? row('dynamicRangePriority', DR_PRIORITY_NAMES[settings.dynamicRangePriority])
      : row('dynamicRange', DYNAMIC_RANGE_NAMES[settings.dynamicRange]),
    row('grain.strength', formatGrain(settings.grain)),
    !mono && row('colorChrome', EFFECT_NAMES[settings.colorChrome]),
    !mono && row('colorChromeBlue', EFFECT_NAMES[settings.colorChromeBlue]),
    row('whiteBalance.mode', formatWhiteBalance(settings.whiteBalance)),
    !priority && row('highlight', formatSigned(settings.highlight)),
    !priority && row('shadow', formatSigned(settings.shadow)),
    !mono && row('color', formatSigned(settings.color)),
    mono &&
      settings.filmSimulation !== 'sepia' &&
      row(
        'monochromaticColor.warmCool',
        `WC ${formatSigned(settings.monochromaticColor.warmCool)} · MG ${formatSigned(settings.monochromaticColor.magentaGreen)}`,
      ),
    row('sharpness', formatSigned(settings.sharpness)),
    row('noiseReduction', formatSigned(settings.noiseReduction)),
    row('clarity', formatSigned(settings.clarity)),
  ];
  return rows.filter((entry): entry is SettingRow => entry !== false);
}

function row(path: SettingsPath, value: string): SettingRow {
  return { path, label: SETTING_NAMES[path], value };
}
