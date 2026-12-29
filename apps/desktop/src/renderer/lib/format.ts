import {
  DR_PRIORITY_NAMES,
  DYNAMIC_RANGE_NAMES,
  EFFECT_NAMES,
  FILM_NAMES,
  formatKelvin,
  formatSigned,
  WHITE_BALANCE_NAMES,
  type DynamicRange,
  type DynamicRangePriority,
  type Effect,
  type FilmSimulation,
  type SettingsPath,
  type SettingValue,
  type WhiteBalanceMode,
} from '@frs/domain';

/** One value of a setting as a person reads it, for the write diff. */
export function formatSetting(path: SettingsPath, value: SettingValue): string {
  if (value === undefined) return '–';
  switch (path) {
    case 'filmSimulation':
      return FILM_NAMES[value as FilmSimulation];
    case 'grain.strength':
    case 'colorChrome':
    case 'colorChromeBlue':
      return EFFECT_NAMES[value as Effect];
    case 'grain.size':
      return value === 'large' ? 'Groß' : 'Klein';
    case 'whiteBalance.mode':
      return WHITE_BALANCE_NAMES[value as WhiteBalanceMode];
    case 'whiteBalance.kelvin':
      return formatKelvin(Number(value));
    case 'dynamicRange':
      return DYNAMIC_RANGE_NAMES[value as DynamicRange];
    case 'dynamicRangePriority':
      return DR_PRIORITY_NAMES[value as DynamicRangePriority];
    default:
      return typeof value === 'number' ? formatSigned(value) : value;
  }
}

const DATE = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

/** "11. Dezember 2026, 14:05" */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return `${DATE.format(date)}, ${TIME.format(date)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toLocaleString('de-DE', { maximumFractionDigits: 0 })} KB`;
}

export const SOURCE_NAMES = {
  manual: 'Eigenes Rezept',
  fujirecipe: 'Importiert',
  ofr: 'Open Fuji Recipe',
  text: 'Aus Text',
  exif: 'Aus Foto-Metadaten',
  camera: 'Von der Kamera',
  look: 'Aus Fotos berechnet',
  claude: 'Mit Claude aus Fotos',
} as const;
