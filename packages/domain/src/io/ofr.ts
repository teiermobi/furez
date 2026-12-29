import { normalizeSettings } from '../recipe/recipe';
import {
  acceptsMonochromaticColor,
  isMonochrome,
  recipeSettingsSchema,
  type DynamicRange,
  type DynamicRangePriority,
  type Effect,
  type FilmSimulation,
  type RecipeSettings,
  type WhiteBalanceMode,
} from '../recipe/schema';
import type { Issue } from '../result';

/**
 * Open Fuji Recipe (OFR) v1 (github.com/gosku/open-fuji-recipe): one flat JSON object per recipe, an envelope
 * (v, hash, name, sensors, source_url, source_attribution) plus settings with snake_case keys and display strings.
 * Fields that do not apply are omitted, never null. Implemented from the field description; the spec text has no
 * licence, so nothing of it is copied.
 */
export const OFR_VERSION = 1;
export const OFR_EXTENSION = '.ofr.json';
/** The X-E5's sensor generation, as OFR names it. */
export const OFR_DEFAULT_SENSORS = ['X-Trans V'];

const FILMS: Readonly<Record<FilmSimulation, string>> = {
  provia: 'Provia',
  velvia: 'Velvia',
  astia: 'Astia',
  classicChrome: 'Classic Chrome',
  proNegHi: 'Pro Neg. Hi',
  proNegStd: 'Pro Neg. Std',
  classicNeg: 'Classic Negative',
  eterna: 'Eterna',
  eternaBleachBypass: 'Eterna Bleach Bypass',
  nostalgicNeg: 'Nostalgic Negative',
  realaAce: 'Reala Ace',
  acros: 'Acros STD',
  acrosYe: 'Acros Yellow',
  acrosR: 'Acros Red',
  acrosG: 'Acros Green',
  monochrome: 'Monochrome STD',
  monochromeYe: 'Monochrome Yellow',
  monochromeR: 'Monochrome Red',
  monochromeG: 'Monochrome Green',
  sepia: 'Sepia',
};

const WHITE_BALANCES: Readonly<Record<WhiteBalanceMode, string>> = {
  auto: 'Auto',
  autoWhitePriority: 'Auto (white priority)',
  autoAmbiencePriority: 'Auto (ambience priority)',
  daylight: 'Daylight',
  shade: 'Shade',
  incandescent: 'Incandescent',
  fluorescent1: 'Fluorescent 1',
  fluorescent2: 'Fluorescent 2',
  fluorescent3: 'Fluorescent 3',
  kelvin: 'Kelvin',
  underwater: 'Underwater',
  custom1: 'Custom 1',
  custom2: 'Custom 2',
  custom3: 'Custom 3',
};

const DYNAMIC_RANGES: Readonly<Record<DynamicRange, string>> = {
  dr100: 'DR100',
  dr200: 'DR200',
  dr400: 'DR400',
  auto: 'DR-Auto',
};

const LEVELS: Readonly<Record<Effect, string>> = { off: 'Off', weak: 'Weak', strong: 'Strong' };
const PRIORITIES: Readonly<Record<DynamicRangePriority, string>> = {
  off: 'Off',
  auto: 'Auto',
  weak: 'Weak',
  strong: 'Strong',
};

export type OfrDocument = Record<string, unknown> & { v: number };

export interface OfrEnvelope {
  name?: string;
  sensors?: string[];
  sourceUrl?: string;
  sourceAttribution?: string;
}

/** Settings → OFR settings fields, omitting what does not apply. */
export function toOfrSettings(input: RecipeSettings): Record<string, string | number> {
  const s = normalizeSettings(input);
  const mono = isMonochrome(s.filmSimulation);
  const fields: Record<string, string | number> = {
    film_simulation: FILMS[s.filmSimulation],
    d_range_priority: PRIORITIES[s.dynamicRangePriority],
    grain_roughness: LEVELS[s.grain.strength],
    white_balance: WHITE_BALANCES[s.whiteBalance.mode],
    white_balance_red: s.whiteBalance.shiftRed,
    white_balance_blue: s.whiteBalance.shiftBlue,
    sharpness: s.sharpness,
    high_iso_nr: s.noiseReduction,
    clarity: s.clarity,
  };
  if (s.dynamicRangePriority === 'off') {
    fields.dynamic_range = DYNAMIC_RANGES[s.dynamicRange];
    fields.highlight = s.highlight;
    fields.shadow = s.shadow;
  }
  if (s.grain.strength !== 'off') fields.grain_size = s.grain.size === 'small' ? 'Small' : 'Large';
  if (!mono) {
    fields.color_chrome_effect = LEVELS[s.colorChrome];
    fields.color_chrome_fx_blue = LEVELS[s.colorChromeBlue];
    fields.color = s.color;
  }
  if (s.whiteBalance.mode === 'kelvin' && s.whiteBalance.kelvin !== undefined)
    fields.wb_kelvin = s.whiteBalance.kelvin;
  if (acceptsMonochromaticColor(s.filmSimulation)) {
    fields.monochromatic_color_warm_cool = s.monochromaticColor.warmCool;
    fields.monochromatic_color_magenta_green = s.monochromaticColor.magentaGreen;
  }
  return fields;
}

export async function toOfrDocument(
  settings: RecipeSettings,
  envelope: OfrEnvelope = {},
): Promise<OfrDocument> {
  const fields = toOfrSettings(settings);
  const sensors = envelope.sensors ?? OFR_DEFAULT_SENSORS;
  const document: OfrDocument = { v: OFR_VERSION, hash: await ofrHash(fields, sensors) };
  if (envelope.name) document.name = asciiName(envelope.name);
  document.sensors = sensors;
  if (envelope.sourceUrl) document.source_url = envelope.sourceUrl;
  if (envelope.sourceAttribution) document.source_attribution = envelope.sourceAttribution;
  return { ...document, ...fields };
}

/**
 * Hash: every settings field present plus `sensors` (empty if absent), keys sorted, compact JSON, UTF-8, SHA-256,
 * lowercase hex. Envelope fields (v, hash, name, source_*) are excluded.
 */
export async function ofrHash(
  settings: Record<string, unknown>,
  sensors: readonly string[] = [],
): Promise<string> {
  const payload: Record<string, unknown> = { ...settings, sensors: [...sensors] };
  const canonical = JSON.stringify(
    Object.fromEntries(
      Object.keys(payload)
        .sort()
        .map((key) => [key, payload[key]]),
    ),
  );
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface ParsedOfr {
  settings: RecipeSettings;
  envelope: OfrEnvelope;
  issues: Issue[];
}

const ENVELOPE_KEYS = new Set(['v', 'hash', 'name', 'sensors', 'source_url', 'source_attribution']);

/** One OFR document → settings. Returns undefined and an issue for documents it must reject (unknown version). */
export async function fromOfrDocument(document: unknown): Promise<ParsedOfr | { error: string }> {
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    return { error: 'kein OFR-Objekt' };
  }
  const doc = document as Record<string, unknown>;
  if (doc.v !== OFR_VERSION) return { error: `OFR-Version ${String(doc.v)} wird nicht unterstützt` };

  const issues: Issue[] = [];
  const text = (key: string): string | undefined => (typeof doc[key] === 'string' ? doc[key] : undefined);
  const number = (key: string): number | undefined => (typeof doc[key] === 'number' ? doc[key] : undefined);
  const lookup = <K extends string>(key: string, table: Readonly<Record<K, string>>): K | undefined => {
    const value = text(key);
    if (value === undefined) return undefined;
    const hit = (Object.keys(table) as K[]).find((k) => table[k].toLowerCase() === value.toLowerCase());
    if (!hit) issues.push({ where: key, message: 'unbekannter Wert', found: value });
    return hit;
  };

  const film = lookup('film_simulation', FILMS);
  if (!film) return { error: 'film_simulation fehlt oder ist unbekannt' };
  const priority = lookup('d_range_priority', PRIORITIES) ?? 'off';
  const wbMode = lookup('white_balance', WHITE_BALANCES) ?? 'auto';
  const strength = lookup('grain_roughness', LEVELS) ?? 'off';

  const candidate = {
    filmSimulation: film,
    grain: { strength, size: text('grain_size')?.toLowerCase() === 'large' ? 'large' : 'small' },
    colorChrome: lookup('color_chrome_effect', LEVELS) ?? 'off',
    colorChromeBlue: lookup('color_chrome_fx_blue', LEVELS) ?? 'off',
    whiteBalance: {
      mode: wbMode,
      ...(wbMode === 'kelvin' ? { kelvin: number('wb_kelvin') } : {}),
      shiftRed: number('white_balance_red') ?? 0,
      shiftBlue: number('white_balance_blue') ?? 0,
    },
    dynamicRange: lookup('dynamic_range', DYNAMIC_RANGES) ?? 'dr100',
    dynamicRangePriority: priority,
    highlight: number('highlight') ?? 0,
    shadow: number('shadow') ?? 0,
    color: number('color') ?? 0,
    sharpness: number('sharpness') ?? 0,
    noiseReduction: number('high_iso_nr') ?? 0,
    clarity: number('clarity') ?? 0,
    monochromaticColor: {
      warmCool: number('monochromatic_color_warm_cool') ?? 0,
      magentaGreen: number('monochromatic_color_magenta_green') ?? 0,
    },
  };
  const parsed = recipeSettingsSchema.safeParse(candidate);
  if (!parsed.success) {
    return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  }

  const envelope: OfrEnvelope = {};
  const name = text('name');
  if (name) envelope.name = name;
  if (Array.isArray(doc.sensors))
    envelope.sensors = doc.sensors.filter((s): s is string => typeof s === 'string');
  const sourceUrl = text('source_url');
  if (sourceUrl) envelope.sourceUrl = sourceUrl;
  const attribution = text('source_attribution');
  if (attribution) envelope.sourceAttribution = attribution;

  const hash = text('hash');
  if (hash) {
    const settingsFields = Object.fromEntries(Object.entries(doc).filter(([key]) => !ENVELOPE_KEYS.has(key)));
    if ((await ofrHash(settingsFields, envelope.sensors ?? [])) !== hash.toLowerCase()) {
      issues.push({ where: 'hash', message: 'Prüfsumme passt nicht zu den Einstellungen', found: hash });
    }
  }
  return { settings: normalizeSettings(parsed.data), envelope, issues };
}

function asciiName(name: string): string {
  return name.replace(/[^\x20-\x7E]/g, '').slice(0, 25);
}
