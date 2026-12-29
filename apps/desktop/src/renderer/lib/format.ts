import {
  formatKelvin,
  formatSigned,
  type DynamicRange,
  type DynamicRangePriority,
  type Effect,
  type FilmSimulation,
  type SettingsPath,
  type SettingValue,
  type WhiteBalanceMode,
} from '@frs/domain';
import type { ShotFacts } from '../../shared/api';
import { say, type Strings } from '../../shared/i18n';

/** One value of a setting as a person reads it, for the write diff. */
export function formatSetting(path: SettingsPath, value: SettingValue, t: Strings): string {
  if (value === undefined) return '–';
  switch (path) {
    case 'filmSimulation':
      return t.values.films[value as FilmSimulation];
    case 'grain.strength':
    case 'colorChrome':
    case 'colorChromeBlue':
      return t.values.effects[value as Effect];
    case 'grain.size':
      return value === 'large' ? t.values.grainSizes.large : t.values.grainSizes.small;
    case 'whiteBalance.mode':
      return t.values.whiteBalance[value as WhiteBalanceMode];
    case 'whiteBalance.kelvin':
      return formatKelvin(Number(value), t);
    case 'dynamicRange':
      return t.values.dynamicRange[value as DynamicRange];
    case 'dynamicRangePriority':
      return t.values.priority[value as DynamicRangePriority];
    default:
      return typeof value === 'number' ? formatSigned(value, t) : value;
  }
}

/** "11. Dezember 2026", "11 December 2026" */
export function formatDate(at: string | Date, t: Strings): string {
  return new Date(at).toLocaleDateString(t.locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

/** "14:05" */
export function formatTime(at: string | number | Date, t: Strings): string {
  return new Date(at).toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit' });
}

/** "11. Dezember 2026, 14:05" */
export function formatDateTime(at: string, t: Strings): string {
  return `${formatDate(at, t)}, ${formatTime(at, t)}`;
}

/** What an interrupted transfer was about: a slot, or the backup that was being restored, named by its date. */
export function formatTarget(target: string, t: Strings): string {
  return /^\d{4}-\d{2}-\d{2}T/.test(target) ? formatDateTime(target, t) : say(target, t);
}

export function formatBytes(bytes: number, t: Strings): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toLocaleString(t.locale, { maximumFractionDigits: 0 })} KB`;
}

/** Names in a row: "Schärfe, Klarheit und Körnung", "Sharpness, Clarity and Grain effect" */
export function formatList(names: readonly string[], t: Strings): string {
  return new Intl.ListFormat(t.locale).format(names);
}

/** What a photo says about itself; main keeps its numbers with a decimal comma. */
export function shotFacts(facts: ShotFacts, t: Strings): ShotFacts {
  if (t.locale.startsWith('de')) return facts;
  return Object.fromEntries(
    Object.entries(facts as Record<string, string>).map(([key, text]) => [
      key,
      text.replace(/(\d),(\d)/g, '$1.$2'),
    ]),
  );
}
