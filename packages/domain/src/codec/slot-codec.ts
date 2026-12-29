import { normalizeSettings, DEFAULT_SETTINGS, diffSettings, type SettingChange } from '../recipe/recipe';
import {
  acceptsMonochromaticColor,
  isMonochrome,
  type DynamicRange,
  type DynamicRangePriority,
  type Effect,
  type FilmSimulation,
  type Grain,
  type RecipeSettings,
  type WhiteBalanceMode,
} from '../recipe/schema';
import type { Issue } from '../result';

/**
 * C1–C7 over PTP: recipe settings ⇄ raw u16 property values ("0xD192": 17), as fuji-bridge reports them.
 * Encodings: ILFforever/fujifilm-ptp-recipes docs/properties.md (CC BY 4.0), zgrimz/fujifilm-ptp-reference
 * docs/03-encodings.md (CC BY 4.0), confirmed on the X-E5 by vekaev/fuji-recipes Bank.swift (MIT).
 */
export const SLOT_PROPERTY = {
  dynamicRange: '0xD190',
  dynamicRangePriority: '0xD191',
  filmSimulation: '0xD192',
  monoWarmCool: '0xD193',
  monoMagentaGreen: '0xD194',
  grain: '0xD195',
  colorChrome: '0xD196',
  colorChromeBlue: '0xD197',
  whiteBalance: '0xD199',
  shiftRed: '0xD19A',
  shiftBlue: '0xD19B',
  kelvin: '0xD19C',
  highlight: '0xD19D',
  shadow: '0xD19E',
  color: '0xD19F',
  sharpness: '0xD1A0',
  noiseReduction: '0xD1A1',
  clarity: '0xD1A2',
} as const;
export type SlotProperty = (typeof SLOT_PROPERTY)[keyof typeof SLOT_PROPERTY];

/** Raw values of one slot, keyed by property code. */
export type RawSlotValues = Readonly<Partial<Record<string, number>>>;

/** Film simulation codes of 0xD192, 1…20. */
const FILM_CODES: readonly FilmSimulation[] = [
  'provia',
  'velvia',
  'astia',
  'proNegHi',
  'proNegStd',
  'monochrome',
  'monochromeYe',
  'monochromeR',
  'monochromeG',
  'sepia',
  'classicChrome',
  'acros',
  'acrosYe',
  'acrosR',
  'acrosG',
  'eterna',
  'classicNeg',
  'eternaBleachBypass',
  'nostalgicNeg',
  'realaAce',
];

const EFFECT_CODES: Record<Effect, number> = { off: 1, weak: 2, strong: 3 };

const WHITE_BALANCE_CODES: Record<WhiteBalanceMode, number> = {
  auto: 0x0002,
  autoWhitePriority: 0x8020,
  autoAmbiencePriority: 0x8021,
  daylight: 0x0004,
  incandescent: 0x0006,
  underwater: 0x0008,
  fluorescent1: 0x8001,
  fluorescent2: 0x8002,
  fluorescent3: 0x8003,
  shade: 0x8006,
  kelvin: 0x8007,
  custom1: 0x8008,
  custom2: 0x8009,
  custom3: 0x800a,
};

const DR_PRIORITY_CODES: Record<DynamicRangePriority, number> = { off: 0, weak: 1, strong: 2, auto: 0x8000 };

/** Dynamic range in percent; Auto is 0xFFFF (0 seen on older bodies, also read as Auto). */
const DR_AUTO = 0xffff;
const DR_CODES: Record<Exclude<DynamicRange, 'auto'>, number> = { dr100: 100, dr200: 200, dr400: 400 };

/** High ISO NR is not linear (zgrimz docs/03-encodings.md). */
const NOISE_REDUCTION_CODES: ReadonlyMap<number, number> = new Map([
  [-4, 0x8000],
  [-3, 0x7000],
  [-2, 0x4000],
  [-1, 0x3000],
  [0, 0x2000],
  [1, 0x1000],
  [2, 0x0000],
  [3, 0x6000],
  [4, 0x5000],
]);

/** Grain 0xD195: 1 off, 2 weak/small, 3 strong/small, 4 weak/large, 5 strong/large; 6 and 7 read back as off. */
const GRAIN_OFF_READBACKS = new Set([1, 6, 7]);

/** Tones, colour, sharpness, clarity and monochromatic colour are signed and scaled by ten. */
const TENTHS = 10;

export function toSigned16(raw: number): number {
  return raw >= 0x8000 ? raw - 0x10000 : raw;
}

export function fromSigned16(value: number): number {
  return value < 0 ? value + 0x10000 : value;
}

export interface DecodedSlot {
  settings: RecipeSettings;
  issues: Issue[];
}

/** Raw slot values → settings. Unknown codes become issues and leave the default in place. */
export function decodeSlot(raw: RawSlotValues): DecodedSlot {
  const issues: Issue[] = [];
  const get = (code: SlotProperty): number | undefined => raw[code];
  const unknown = (where: string, code: SlotProperty) => {
    issues.push({ where, message: 'unbekannter Kamerawert', found: `${code} = ${String(get(code))}` });
  };

  const settings: RecipeSettings = structuredClone(DEFAULT_SETTINGS);

  const film = get(SLOT_PROPERTY.filmSimulation);
  const filmName = film === undefined ? undefined : FILM_CODES[film - 1];
  if (filmName) settings.filmSimulation = filmName;
  else unknown('filmSimulation', SLOT_PROPERTY.filmSimulation);

  const grain = decodeGrain(get(SLOT_PROPERTY.grain));
  if (grain) settings.grain = grain;
  else unknown('grain', SLOT_PROPERTY.grain);

  for (const [key, code] of [
    ['colorChrome', SLOT_PROPERTY.colorChrome],
    ['colorChromeBlue', SLOT_PROPERTY.colorChromeBlue],
  ] as const) {
    const effect = keyOf(EFFECT_CODES, get(code));
    if (effect) settings[key] = effect;
    else if (get(code) !== undefined) unknown(key, code);
  }

  const wbMode = keyOf(WHITE_BALANCE_CODES, get(SLOT_PROPERTY.whiteBalance));
  if (wbMode) settings.whiteBalance.mode = wbMode;
  else unknown('whiteBalance.mode', SLOT_PROPERTY.whiteBalance);
  const kelvin = get(SLOT_PROPERTY.kelvin);
  if (wbMode === 'kelvin' && kelvin !== undefined) settings.whiteBalance.kelvin = kelvin;
  settings.whiteBalance.shiftRed = toSigned16(get(SLOT_PROPERTY.shiftRed) ?? 0);
  settings.whiteBalance.shiftBlue = toSigned16(get(SLOT_PROPERTY.shiftBlue) ?? 0);

  const priority = keyOf(DR_PRIORITY_CODES, get(SLOT_PROPERTY.dynamicRangePriority) ?? 0);
  if (priority) settings.dynamicRangePriority = priority;
  else unknown('dynamicRangePriority', SLOT_PROPERTY.dynamicRangePriority);

  const dr = get(SLOT_PROPERTY.dynamicRange);
  if (dr === DR_AUTO || dr === 0) settings.dynamicRange = 'auto';
  else {
    const range = keyOf(DR_CODES, dr);
    if (range) settings.dynamicRange = range;
    else if (dr !== undefined) unknown('dynamicRange', SLOT_PROPERTY.dynamicRange);
  }

  settings.highlight = tenths(get(SLOT_PROPERTY.highlight));
  settings.shadow = tenths(get(SLOT_PROPERTY.shadow));
  settings.color = Math.round(tenths(get(SLOT_PROPERTY.color)));
  settings.sharpness = Math.round(tenths(get(SLOT_PROPERTY.sharpness)));
  settings.clarity = Math.round(tenths(get(SLOT_PROPERTY.clarity)));
  settings.monochromaticColor = {
    warmCool: Math.round(tenths(get(SLOT_PROPERTY.monoWarmCool))),
    magentaGreen: Math.round(tenths(get(SLOT_PROPERTY.monoMagentaGreen))),
  };

  const nr = get(SLOT_PROPERTY.noiseReduction);
  const noiseReduction =
    nr === undefined ? 0 : [...NOISE_REDUCTION_CODES].find(([, code]) => code === nr)?.[0];
  if (noiseReduction === undefined) unknown('noiseReduction', SLOT_PROPERTY.noiseReduction);
  else settings.noiseReduction = noiseReduction;

  for (const [key, value] of [
    ['highlight', settings.highlight],
    ['shadow', settings.shadow],
  ] as const) {
    if (!Number.isInteger(value * 2)) {
      issues.push({ where: key, message: 'keine halbe Stufe', found: String(value) });
      settings[key] = Math.round(value * 2) / 2;
    }
  }

  return { settings: normalizeSettings(settings), issues };
}

/** Settings → raw values for every property that applies (the camera refuses the others). */
export function encodeSlot(input: RecipeSettings): Map<SlotProperty, number> {
  const s = normalizeSettings(input);
  const values = new Map<SlotProperty, number>();
  values.set(SLOT_PROPERTY.filmSimulation, FILM_CODES.indexOf(s.filmSimulation) + 1);
  values.set(SLOT_PROPERTY.dynamicRangePriority, DR_PRIORITY_CODES[s.dynamicRangePriority]);
  if (s.dynamicRangePriority === 'off') {
    values.set(SLOT_PROPERTY.dynamicRange, s.dynamicRange === 'auto' ? DR_AUTO : DR_CODES[s.dynamicRange]);
    values.set(SLOT_PROPERTY.highlight, fromSigned16(Math.round(s.highlight * TENTHS)));
    values.set(SLOT_PROPERTY.shadow, fromSigned16(Math.round(s.shadow * TENTHS)));
  }
  if (acceptsMonochromaticColor(s.filmSimulation)) {
    values.set(SLOT_PROPERTY.monoWarmCool, fromSigned16(s.monochromaticColor.warmCool * TENTHS));
    values.set(SLOT_PROPERTY.monoMagentaGreen, fromSigned16(s.monochromaticColor.magentaGreen * TENTHS));
  }
  values.set(SLOT_PROPERTY.grain, encodeGrain(s.grain));
  if (!isMonochrome(s.filmSimulation)) {
    values.set(SLOT_PROPERTY.colorChrome, EFFECT_CODES[s.colorChrome]);
    values.set(SLOT_PROPERTY.colorChromeBlue, EFFECT_CODES[s.colorChromeBlue]);
    values.set(SLOT_PROPERTY.color, fromSigned16(s.color * TENTHS));
  }
  values.set(SLOT_PROPERTY.whiteBalance, WHITE_BALANCE_CODES[s.whiteBalance.mode]);
  if (s.whiteBalance.mode === 'kelvin' && s.whiteBalance.kelvin !== undefined) {
    values.set(SLOT_PROPERTY.kelvin, s.whiteBalance.kelvin);
  }
  values.set(SLOT_PROPERTY.shiftRed, fromSigned16(s.whiteBalance.shiftRed));
  values.set(SLOT_PROPERTY.shiftBlue, fromSigned16(s.whiteBalance.shiftBlue));
  values.set(SLOT_PROPERTY.sharpness, fromSigned16(s.sharpness * TENTHS));
  values.set(SLOT_PROPERTY.noiseReduction, NOISE_REDUCTION_CODES.get(s.noiseReduction) ?? 0x2000);
  values.set(SLOT_PROPERTY.clarity, fromSigned16(s.clarity * TENTHS));
  return values;
}

/**
 * The order to write in: film first (bodies may reset dependent values when it changes), D-Range Priority before
 * DR and tones (they are locked while it is on), Kelvin right after the WB mode and before the shifts.
 * Sources: zgrimz docs/04-custom-slots.md, ILFforever docs/protocol.md.
 */
export const SLOT_WRITE_ORDER: readonly SlotProperty[] = [
  SLOT_PROPERTY.filmSimulation,
  SLOT_PROPERTY.dynamicRangePriority,
  SLOT_PROPERTY.dynamicRange,
  SLOT_PROPERTY.monoWarmCool,
  SLOT_PROPERTY.monoMagentaGreen,
  SLOT_PROPERTY.grain,
  SLOT_PROPERTY.colorChrome,
  SLOT_PROPERTY.colorChromeBlue,
  SLOT_PROPERTY.whiteBalance,
  SLOT_PROPERTY.kelvin,
  SLOT_PROPERTY.shiftRed,
  SLOT_PROPERTY.shiftBlue,
  SLOT_PROPERTY.highlight,
  SLOT_PROPERTY.shadow,
  SLOT_PROPERTY.color,
  SLOT_PROPERTY.sharpness,
  SLOT_PROPERTY.noiseReduction,
  SLOT_PROPERTY.clarity,
];

export interface SlotWrite {
  code: SlotProperty;
  value: number;
}

/**
 * The writes that turn `current` into `target`, in camera order. Only differing values, except when the film
 * changes: then every applicable value, since a film change may reset others on the body.
 */
export function planSlotWrite(current: RawSlotValues, target: RecipeSettings): SlotWrite[] {
  const wanted = encodeSlot(target);
  const filmChanges = current[SLOT_PROPERTY.filmSimulation] !== wanted.get(SLOT_PROPERTY.filmSimulation);
  return SLOT_WRITE_ORDER.flatMap((code) => {
    const value = wanted.get(code);
    if (value === undefined) return [];
    if (!filmChanges && sameRawValue(code, current[code], value)) return [];
    return [{ code, value }];
  });
}

/** What the camera holds after a write versus what was wanted, compared by meaning. */
export function verifySlot(target: RecipeSettings, after: RawSlotValues): SettingChange[] {
  return diffSettings(target, decodeSlot(after).settings);
}

/** Slot names: up to 25 printable ASCII characters (zgrimz docs/03-encodings.md). */
export const SLOT_NAME_MAX_LENGTH = 25;

const TRANSLITERATIONS: Readonly<Record<string, string>> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  Ä: 'Ae',
  Ö: 'Oe',
  Ü: 'Ue',
  ß: 'ss',
  '–': '-',
  '—': '-',
  '·': '-',
  '’': "'",
  '„': '"',
  '“': '"',
  '”': '"',
};

/** A recipe name the camera accepts: transliterated, printable ASCII only, at most 25 characters. */
export function cameraSlotName(name: string): string {
  const transliterated = Array.from(name, (char) => TRANSLITERATIONS[char] ?? char).join('');
  const ascii = transliterated.normalize('NFKD').replace(/[^\x20-\x7E]/g, '');
  return ascii.replace(/\s+/g, ' ').trim().slice(0, SLOT_NAME_MAX_LENGTH).trim();
}

function sameRawValue(code: SlotProperty, current: number | undefined, wanted: number): boolean {
  if (code === SLOT_PROPERTY.grain && wanted === 1) return GRAIN_OFF_READBACKS.has(current ?? -1);
  if (code === SLOT_PROPERTY.dynamicRange && wanted === DR_AUTO) return current === DR_AUTO || current === 0;
  return current === wanted;
}

function decodeGrain(raw: number | undefined): Grain | undefined {
  switch (raw) {
    case undefined:
    case 1:
    case 6:
    case 7:
      return { strength: 'off', size: 'small' };
    case 2:
      return { strength: 'weak', size: 'small' };
    case 3:
      return { strength: 'strong', size: 'small' };
    case 4:
      return { strength: 'weak', size: 'large' };
    case 5:
      return { strength: 'strong', size: 'large' };
    default:
      return undefined;
  }
}

function encodeGrain(grain: Grain): number {
  if (grain.strength === 'off') return 1;
  const small = grain.size === 'small';
  if (grain.strength === 'weak') return small ? 2 : 4;
  return small ? 3 : 5;
}

function tenths(raw: number | undefined): number {
  return raw === undefined ? 0 : toSigned16(raw) / TENTHS;
}

function keyOf<K extends string>(table: Record<K, number>, value: number | undefined): K | undefined {
  if (value === undefined) return undefined;
  return (Object.keys(table) as K[]).find((key) => table[key] === value);
}

const MONO_FILM_CODES = new Set(FILM_CODES.flatMap((film, index) => (isMonochrome(film) ? [index + 1] : [])));
const SEPIA_CODE = FILM_CODES.indexOf('sepia') + 1;

/**
 * The writes that put a slot back to raw values read earlier (rollback), in camera order. Works on raw values so
 * a value the app cannot decode still goes back unchanged. Skips what the camera refuses for the original
 * film and modes: DR and tones while D-Range Priority is on, Kelvin outside Kelvin mode, colour-only values on
 * monochrome films and monochromatic colour on colour films and Sepia.
 */
export function planRawRestore(current: RawSlotValues, original: RawSlotValues): SlotWrite[] {
  const film = original[SLOT_PROPERTY.filmSimulation];
  const mono = film !== undefined && MONO_FILM_CODES.has(film);
  const skipped = new Set<SlotProperty>();
  if ((original[SLOT_PROPERTY.dynamicRangePriority] ?? 0) !== DR_PRIORITY_CODES.off) {
    skipped.add(SLOT_PROPERTY.dynamicRange).add(SLOT_PROPERTY.highlight).add(SLOT_PROPERTY.shadow);
  }
  if (original[SLOT_PROPERTY.whiteBalance] !== WHITE_BALANCE_CODES.kelvin) skipped.add(SLOT_PROPERTY.kelvin);
  if (mono) {
    skipped.add(SLOT_PROPERTY.colorChrome).add(SLOT_PROPERTY.colorChromeBlue).add(SLOT_PROPERTY.color);
  }
  if (!mono || film === SEPIA_CODE) {
    skipped.add(SLOT_PROPERTY.monoWarmCool).add(SLOT_PROPERTY.monoMagentaGreen);
  }
  const filmChanges = current[SLOT_PROPERTY.filmSimulation] !== film;
  return SLOT_WRITE_ORDER.flatMap((code) => {
    const value = original[code];
    if (value === undefined || skipped.has(code)) return [];
    if (!filmChanges && current[code] === value) return [];
    return [{ code, value }];
  });
}
