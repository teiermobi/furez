import {
  acceptsMonochromaticColor,
  DEFAULT_SETTINGS,
  isMonochrome,
  type RecipeSettings,
  type SettingChange,
  type SettingsPath,
  type SettingValue,
} from '@frs/domain';
import type { Strings } from '../i18n/strings';

/** The rows of a recipe, in the order of the camera's menu. Each opens an editor of its own. */
export type RowId =
  | 'film'
  | 'range'
  | 'grain'
  | 'colorChrome'
  | 'colorChromeBlue'
  | 'whiteBalance'
  | 'kelvin'
  | 'shift'
  | 'highlight'
  | 'shadow'
  | 'color'
  | 'tint'
  | 'sharpness'
  | 'noiseReduction'
  | 'clarity';

/** Where the temperature starts when someone turns to it: about the light of noon. */
export const FIRST_KELVIN = 5500;

export interface Row {
  id: RowId;
  label: string;
  value: string;
}

/** "+1,5", "−2", "0": a real minus sign and the decimal mark of the language. */
export function signed(value: number, t: Strings): string {
  const digits = String(Math.abs(value));
  const magnitude = t.locale.startsWith('de') ? digits.replace('.', ',') : digits;
  return value > 0 ? `+${magnitude}` : value < 0 ? `−${magnitude}` : '0';
}

export function kelvin(value: number, t: Strings): string {
  return `${String(value).replace(/(\d)(\d{3})$/, `$1${t.locale.startsWith('de') ? '.' : ','}$2`)} K`;
}

export function grain(value: RecipeSettings['grain'], t: Strings): string {
  const strength = t.values.effects[value.strength];
  return value.strength === 'off'
    ? strength
    : `${strength}, ${t.values.grainSizes[value.size].toLowerCase()}`;
}

/** What moves the white balance from its light, on both of its scales. */
export function shift({ shiftRed, shiftBlue }: RecipeSettings['whiteBalance'], t: Strings): string {
  return shiftRed === 0 && shiftBlue === 0 ? '0' : t.values.shift(signed(shiftRed, t), signed(shiftBlue, t));
}

/** Fields that do not apply to a film are left out, as on the camera. */
export function rowsOf(settings: RecipeSettings, t: Strings): Row[] {
  const names = t.values.settings;
  const colour = !isMonochrome(settings.filmSimulation);
  const priority = settings.dynamicRangePriority !== 'off';
  const byKelvin = settings.whiteBalance.mode === 'kelvin';
  const row = (id: RowId, path: SettingsPath, value: string): Row => ({ id, label: names[path], value });
  const level = (id: RowId & SettingsPath): Row => row(id, id, signed(settings[id] as number, t));
  const { warmCool, magentaGreen } = settings.monochromaticColor;
  return [
    row('film', 'filmSimulation', t.values.films[settings.filmSimulation]),
    row(
      'range',
      'dynamicRange',
      priority
        ? t.values.byPriority(t.values.priority[settings.dynamicRangePriority])
        : t.values.dynamicRange[settings.dynamicRange],
    ),
    row('grain', 'grain.strength', grain(settings.grain, t)),
    ...(colour
      ? [
          row('colorChrome', 'colorChrome', t.values.effects[settings.colorChrome]),
          row('colorChromeBlue', 'colorChromeBlue', t.values.effects[settings.colorChromeBlue]),
        ]
      : []),
    row(
      'whiteBalance',
      'whiteBalance.mode',
      byKelvin ? t.values.byKelvin : t.values.whiteBalance[settings.whiteBalance.mode],
    ),
    ...(byKelvin
      ? [row('kelvin', 'whiteBalance.kelvin', kelvin(settings.whiteBalance.kelvin ?? FIRST_KELVIN, t))]
      : []),
    { id: 'shift', label: t.values.shiftName, value: shift(settings.whiteBalance, t) },
    ...(priority ? [] : [level('highlight'), level('shadow')]),
    ...(colour ? [level('color')] : []),
    ...(acceptsMonochromaticColor(settings.filmSimulation)
      ? [
          {
            id: 'tint' as const,
            label: t.values.tint,
            value:
              warmCool === 0 && magentaGreen === 0
                ? '0'
                : `${signed(warmCool, t)} / ${signed(magentaGreen, t)}`,
          },
        ]
      : []),
    level('sharpness'),
    level('noiseReduction'),
    level('clarity'),
  ];
}

export type SectionId = 'film' | 'light' | 'colour';

/** Three groups in plain words, each in the order of the camera's menu. */
const SECTIONS: Readonly<Record<SectionId, readonly RowId[]>> = {
  film: ['film', 'tint', 'grain', 'sharpness', 'noiseReduction', 'clarity'],
  light: ['range', 'highlight', 'shadow'],
  colour: ['whiteBalance', 'kelvin', 'shift', 'color', 'colorChrome', 'colorChromeBlue'],
};

export function sectionsOf(settings: RecipeSettings, t: Strings): { id: SectionId; rows: Row[] }[] {
  const rows = rowsOf(settings, t);
  return (Object.keys(SECTIONS) as SectionId[]).map((id) => ({
    id,
    rows: SECTIONS[id].flatMap((wanted) => rows.filter((row) => row.id === wanted)),
  }));
}

/** What a value is when nobody has touched it. */
export function neutral(row: RowId, { whiteBalance }: RecipeSettings): Partial<RecipeSettings> {
  const plain = DEFAULT_SETTINGS;
  switch (row) {
    case 'film':
      return { filmSimulation: plain.filmSimulation };
    case 'range':
      return { dynamicRange: plain.dynamicRange, dynamicRangePriority: plain.dynamicRangePriority };
    case 'whiteBalance':
      return { whiteBalance: { ...whiteBalance, mode: plain.whiteBalance.mode } };
    case 'kelvin':
      return { whiteBalance: { ...whiteBalance, kelvin: FIRST_KELVIN } };
    case 'shift':
      return { whiteBalance: { ...whiteBalance, shiftRed: 0, shiftBlue: 0 } };
    case 'tint':
      return { monochromaticColor: plain.monochromaticColor };
    default:
      return { [row]: plain[row] };
  }
}

/** One value in words, for the list of what a transfer changes. */
export function valueText(path: SettingsPath, value: SettingValue, t: Strings): string {
  if (value === undefined) return '–';
  if (typeof value === 'number') return path === 'whiteBalance.kelvin' ? kelvin(value, t) : signed(value, t);
  const words = wordsOf(path, t);
  return words[value] ?? value;
}

function wordsOf(path: SettingsPath, t: Strings): Readonly<Record<string, string>> {
  switch (path) {
    case 'filmSimulation':
      return t.values.films;
    case 'whiteBalance.mode':
      return t.values.whiteBalance;
    case 'dynamicRange':
      return t.values.dynamicRange;
    case 'dynamicRangePriority':
      return t.values.priority;
    case 'grain.size':
      return t.values.grainSizes;
    default:
      return t.values.effects;
  }
}

export interface ChangeRow {
  path: SettingsPath;
  label: string;
  before: string;
  after: string;
}

/** Keeps the words of one value on one line. */
const whole = (text: string): string => text.replaceAll(' ', '\u00a0');

export function changeRows(changes: readonly SettingChange[], t: Strings): ChangeRow[] {
  return changes.map(({ path, before, after }) => ({
    path,
    label: path.startsWith('whiteBalance.shift')
      ? `${t.values.settings['whiteBalance.mode']} ${t.values.settings[path]}`
      : t.values.settings[path],
    before: whole(valueText(path, before, t)),
    after: whole(valueText(path, after, t)),
  }));
}

/** "28. Dezember, 21:14" / "28 December, 21:14" */
export function moment(iso: string, t: Strings): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString(t.locale, { day: 'numeric', month: 'long' });
  const time = date.toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit' });
  return `${whole(day)}, ${time}`;
}
