import { DEFAULT_SETTINGS, normalizeSettings } from '../recipe/recipe';
import { FILM_NAMES } from '../recipe/labels';
import {
  KELVIN,
  RANGES,
  isMonochrome,
  type Advice,
  type Effect,
  type FilmSimulation,
  type RecipeSettings,
  type WhiteBalanceMode,
} from '../recipe/schema';
import type { Issue } from '../result';

/**
 * Recipes as people share them in posts and forums ("Highlight: -1"), Fuji X Weekly style, English or German keys.
 * Parsing is forgiving about spelling and strict about values: a value it can't read becomes an issue, never a guess.
 */
export interface ParsedText {
  name?: string;
  settings: RecipeSettings;
  advice: Advice;
  /** Settings the text named explicitly; the rest are defaults. */
  found: string[];
  issues: Issue[];
}

type Handler = (value: string, state: ParseState) => string | undefined;

interface ParseState {
  settings: RecipeSettings;
  advice: Advice;
}

const FILM_ALIASES: readonly [RegExp, FilmSimulation][] = [
  [/eterna\s*bleach|bleach\s*bypass/, 'eternaBleachBypass'],
  [/eterna|cinema/, 'eterna'],
  [/classic\s*chrome/, 'classicChrome'],
  [/classic\s*neg/, 'classicNeg'],
  [/nostalgic/, 'nostalgicNeg'],
  [/reala/, 'realaAce'],
  [/pro\s*neg\.?\s*(hi|high)/, 'proNegHi'],
  [/pro\s*neg\.?\s*(std|standard)/, 'proNegStd'],
  [/acros.*(\+\s*ye|yellow|\bye\b)/, 'acrosYe'],
  [/acros.*(\+\s*r\b|red|\br\b)/, 'acrosR'],
  [/acros.*(\+\s*g\b|green|\bg\b)/, 'acrosG'],
  [/acros/, 'acros'],
  [/sepia/, 'sepia'],
  [/(monochrom|b&w|b\/w|black\s*and\s*white|schwarz).*(\+\s*ye|yellow|gelb|\bye\b)/, 'monochromeYe'],
  [/(monochrom|b&w|b\/w|black\s*and\s*white|schwarz).*(\+\s*r\b|red|rot|\br\b)/, 'monochromeR'],
  [/(monochrom|b&w|b\/w|black\s*and\s*white|schwarz).*(\+\s*g\b|green|grün|\bg\b)/, 'monochromeG'],
  [/monochrom|b&w|b\/w|black\s*and\s*white|schwarz/, 'monochrome'],
  [/velvia|vivid/, 'velvia'],
  [/astia|soft/, 'astia'],
  [/provia|standard/, 'provia'],
];

const EFFECTS: readonly [RegExp, Effect][] = [
  [/^(off|aus|none|n\/a)\b/, 'off'],
  [/^(weak|schwach|low)\b/, 'weak'],
  [/^(strong|stark|high)\b/, 'strong'],
];

const WHITE_BALANCE: readonly [RegExp, WhiteBalanceMode][] = [
  [/white\s*priority|weiß-?priorität/, 'autoWhitePriority'],
  [/ambience|ambiance|stimmung/, 'autoAmbiencePriority'],
  [/daylight|sunny|fine|tageslicht/, 'daylight'],
  [/shade|schatten/, 'shade'],
  [/fluorescent\s*(light\s*)?1|leuchtstoff\s*1/, 'fluorescent1'],
  [/fluorescent\s*(light\s*)?2|leuchtstoff\s*2/, 'fluorescent2'],
  [/fluorescent\s*(light\s*)?3|leuchtstoff\s*3/, 'fluorescent3'],
  [/incandescent|tungsten|glühlampe|kunstlicht/, 'incandescent'],
  [/underwater|unterwasser/, 'underwater'],
  [/custom\s*1|eigener\s*wa?\s*1/, 'custom1'],
  [/custom\s*2|eigener\s*wa?\s*2/, 'custom2'],
  [/custom\s*3|eigener\s*wa?\s*3/, 'custom3'],
  [/auto/, 'auto'],
];

const HANDLERS: readonly [RegExp, Handler][] = [
  [/^(film\s*simulation|film\s*sim|filmsimulation|simulation)$/, film],
  [/^(dynamic\s*range|dr|dynamikbereich)$/, dynamicRange],
  [/^(d[\s-]*range[\s-]*(priority|priorität)|dr[\s-]*priority|drp)$/, dynamicRangePriority],
  [/^(grain(\s*effect)?|körnung|korn)$/, grain],
  [
    /^(color\s*chrome(\s*effect)?|colour\s*chrome(\s*effect)?)$/,
    (v, s) => effect(v, (e) => (s.settings.colorChrome = e)),
  ],
  [
    /^(colou?r\s*chrome\s*(fx\s*)?blue|cc\s*fx\s*blue|color\s*chrome\s*fx\s*blau)$/,
    (v, s) => effect(v, (e) => (s.settings.colorChromeBlue = e)),
  ],
  [/^(white\s*balance|wb|weißabgleich|weissabgleich)$/, whiteBalance],
  [/^(highlights?(\s*tone)?|lichter)$/, (v, s) => tone(v, (n) => (s.settings.highlight = n))],
  [/^(shadows?(\s*tone)?|schatten)$/, (v, s) => tone(v, (n) => (s.settings.shadow = n))],
  [
    /^(colou?r|saturation|farbe|sättigung)$/,
    (v, s) => integer(v, RANGES.color, (n) => (s.settings.color = n)),
  ],
  [/^(sharpness|schärfe)$/, (v, s) => integer(v, RANGES.sharpness, (n) => (s.settings.sharpness = n))],
  [
    /^((high\s*iso\s*)?(nr|noise\s*reduction)|rauschunterdrückung|rauschreduzierung)$/,
    (v, s) => integer(v, RANGES.noiseReduction, (n) => (s.settings.noiseReduction = n)),
  ],
  [/^(clarity|klarheit)$/, (v, s) => integer(v, RANGES.clarity, (n) => (s.settings.clarity = n))],
  [/^(monochromatic\s*colou?r|toning|monochrom(e|atische)?\s*farbe|tönung)$/, monochromaticColor],
  [/^(iso)$/, (v, s) => ((s.advice.iso = v), undefined)],
  [
    /^(exposure\s*compensation|exposure|ev|belichtungskorrektur)$/,
    (v, s) => ((s.advice.exposureCompensation = v), undefined),
  ],
  [/^(lens|objektiv)$/, (v, s) => ((s.advice.lens = v), undefined)],
];

export function parseRecipeText(text: string): ParsedText {
  const state: ParseState = { settings: structuredClone(DEFAULT_SETTINGS), advice: {} };
  const found: string[] = [];
  const issues: Issue[] = [];
  let name: string | undefined;

  const lines = text.split(/\r?\n/);
  lines.forEach((rawLine, index) => {
    const line = rawLine.replace(/^[\s•*\-–]+/, '').trim();
    if (!line) return;
    const match = /^([^:]{1,40}):\s*(.*)$/.exec(line);
    if (!match) {
      if (name === undefined && found.length === 0 && line.length <= 80) name = line.replace(/^#+\s*/, '');
      return;
    }
    const key = normalizeKey(match[1] ?? '');
    const value = (match[2] ?? '').trim();
    const handler = HANDLERS.find(([pattern]) => pattern.test(key));
    if (!handler) {
      issues.push({ where: `Zeile ${index + 1}`, message: 'unbekannte Einstellung', found: line });
      return;
    }
    const problem = handler[1](value, state);
    if (problem) issues.push({ where: `Zeile ${index + 1}`, message: problem, found: line });
    else found.push(key);
  });

  const result: ParsedText = {
    settings: normalizeSettings(state.settings),
    advice: state.advice,
    found,
    issues,
  };
  if (name !== undefined) result.name = name;
  return result;
}

/** A recipe as shareable text, English keys (the format most people paste). */
export function formatRecipeText(name: string, input: RecipeSettings, advice: Advice = {}): string {
  const s = normalizeSettings(input);
  const mono = isMonochrome(s.filmSimulation);
  const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);
  const capitalize = (value: string) => (value[0]?.toUpperCase() ?? '') + value.slice(1);
  const wb =
    s.whiteBalance.mode === 'kelvin' && s.whiteBalance.kelvin !== undefined
      ? `${s.whiteBalance.kelvin}K`
      : ENGLISH_WB[s.whiteBalance.mode];
  const lines = [
    name,
    '',
    `Film Simulation: ${FILM_NAMES[s.filmSimulation].replace('Monochrom', 'Monochrome')}`,
    s.dynamicRangePriority === 'off'
      ? `Dynamic Range: ${s.dynamicRange === 'auto' ? 'DR-Auto' : s.dynamicRange.toUpperCase()}`
      : `D-Range Priority: ${capitalize(s.dynamicRangePriority)}`,
    `Grain Effect: ${s.grain.strength === 'off' ? 'Off' : `${capitalize(s.grain.strength)}, ${capitalize(s.grain.size)}`}`,
    !mono && `Color Chrome Effect: ${capitalize(s.colorChrome)}`,
    !mono && `Color Chrome FX Blue: ${capitalize(s.colorChromeBlue)}`,
    `White Balance: ${wb}, ${signed(s.whiteBalance.shiftRed)} Red & ${signed(s.whiteBalance.shiftBlue)} Blue`,
    s.dynamicRangePriority === 'off' && `Highlight: ${signed(s.highlight)}`,
    s.dynamicRangePriority === 'off' && `Shadow: ${signed(s.shadow)}`,
    !mono && `Color: ${signed(s.color)}`,
    mono &&
      s.filmSimulation !== 'sepia' &&
      `Monochromatic Color: WC ${signed(s.monochromaticColor.warmCool)} & MG ${signed(s.monochromaticColor.magentaGreen)}`,
    `Sharpness: ${signed(s.sharpness)}`,
    `High ISO NR: ${signed(s.noiseReduction)}`,
    `Clarity: ${signed(s.clarity)}`,
    advice.iso && `ISO: ${advice.iso}`,
    advice.exposureCompensation && `Exposure Compensation: ${advice.exposureCompensation}`,
  ];
  return lines.filter((line): line is string => typeof line === 'string').join('\n');
}

const ENGLISH_WB: Readonly<Record<WhiteBalanceMode, string>> = {
  auto: 'Auto',
  autoWhitePriority: 'Auto White Priority',
  autoAmbiencePriority: 'Auto Ambience Priority',
  daylight: 'Daylight',
  shade: 'Shade',
  fluorescent1: 'Fluorescent 1',
  fluorescent2: 'Fluorescent 2',
  fluorescent3: 'Fluorescent 3',
  incandescent: 'Incandescent',
  underwater: 'Underwater',
  kelvin: 'Kelvin',
  custom1: 'Custom 1',
  custom2: 'Custom 2',
  custom3: 'Custom 3',
};

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_.]/g, ' ').replace(/\s+/g, ' ').trim();
}

function film(value: string, state: ParseState): string | undefined {
  const text = value.toLowerCase();
  const hit = FILM_ALIASES.find(([pattern]) => pattern.test(text));
  if (!hit) return 'unbekannte Filmsimulation';
  state.settings.filmSimulation = hit[1];
  return undefined;
}

function dynamicRange(value: string, state: ParseState): string | undefined {
  const text = value.toLowerCase().replace(/\s/g, '');
  if (text.includes('auto')) state.settings.dynamicRange = 'auto';
  else if (text.includes('400')) state.settings.dynamicRange = 'dr400';
  else if (text.includes('200')) state.settings.dynamicRange = 'dr200';
  else if (text.includes('100')) state.settings.dynamicRange = 'dr100';
  else return 'unbekannter Dynamikbereich';
  return undefined;
}

function dynamicRangePriority(value: string, state: ParseState): string | undefined {
  const text = value.toLowerCase();
  if (/off|aus/.test(text)) state.settings.dynamicRangePriority = 'off';
  else if (text.includes('auto')) state.settings.dynamicRangePriority = 'auto';
  else if (/weak|schwach/.test(text)) state.settings.dynamicRangePriority = 'weak';
  else if (/strong|stark/.test(text)) state.settings.dynamicRangePriority = 'strong';
  else return 'unbekannte D-Range-Priorität';
  return undefined;
}

function grain(value: string, state: ParseState): string | undefined {
  const text = value.toLowerCase();
  const strength = EFFECTS.find(([pattern]) => pattern.test(text.trim()))?.[1];
  if (!strength) return 'unbekannte Körnung';
  state.settings.grain.strength = strength;
  state.settings.grain.size = /large|groß|gross/.test(text) ? 'large' : 'small';
  return undefined;
}

function effect(value: string, apply: (effect: Effect) => void): string | undefined {
  const hit = EFFECTS.find(([pattern]) => pattern.test(value.toLowerCase().trim()))?.[1];
  if (!hit) return 'unbekannte Stufe';
  apply(hit);
  return undefined;
}

function whiteBalance(value: string, state: ParseState): string | undefined {
  const text = value.toLowerCase();
  const wb = state.settings.whiteBalance;
  const kelvin = /(\d{4,5})\s*k\b/.exec(text);
  if (kelvin) {
    const k = Number(kelvin[1]);
    if (k < KELVIN.min || k > KELVIN.max)
      return `Farbtemperatur ${k} K liegt außerhalb ${KELVIN.min}–${KELVIN.max} K`;
    wb.mode = 'kelvin';
    wb.kelvin = Math.round(k / KELVIN.step) * KELVIN.step;
  } else {
    const mode = WHITE_BALANCE.find(([pattern]) => pattern.test(text))?.[1];
    if (!mode) return 'unbekannter Weißabgleich';
    wb.mode = mode;
  }
  const shifts: [string | undefined, (n: number) => void][] = [
    [findShift(text, 'red|rot', 'r'), (n) => (wb.shiftRed = n)],
    [findShift(text, 'blue|blau', 'b'), (n) => (wb.shiftBlue = n)],
  ];
  for (const [found, apply] of shifts) {
    if (found === undefined) continue;
    const n = parseNumber(found);
    if (n === undefined || !Number.isInteger(n) || Math.abs(n) > RANGES.whiteBalanceShift.max) {
      return 'WB-Shift muss zwischen −9 und +9 liegen';
    }
    apply(n);
  }
  return undefined;
}

/**
 * A WB shift in any common spelling: "+2 Red", "Red +2", "R+2", "+2R". Patterns go from least to most ambiguous,
 * so "R+2 B-4" never reads the +2 as blue.
 */
function findShift(text: string, words: string, letter: string): string | undefined {
  const number = '([+\\-−]?\\s*\\d+)';
  const patterns = [
    new RegExp(`${number}\\s*(?:${words})\\b`),
    new RegExp(`\\b(?:${words})\\s*:?\\s*${number}`),
    new RegExp(`\\b${letter}\\s*:?\\s*([+\\-−]\\s*\\d+)`),
    new RegExp(`([+\\-−]\\d+)\\s*${letter}\\b`),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1] !== undefined) return match[1];
  }
  return undefined;
}

function tone(value: string, apply: (n: number) => void): string | undefined {
  const n = parseNumber(value);
  if (n === undefined) return 'keine Zahl';
  if (n < RANGES.tone.min || n > RANGES.tone.max || !Number.isInteger(n * 2)) {
    return `Wert muss zwischen ${RANGES.tone.min} und +${RANGES.tone.max} in halben Stufen liegen`;
  }
  apply(n);
  return undefined;
}

function integer(
  value: string,
  range: { min: number; max: number },
  apply: (n: number) => void,
): string | undefined {
  const n = parseNumber(value);
  if (n === undefined) return 'keine Zahl';
  if (!Number.isInteger(n) || n < range.min || n > range.max) {
    return `Wert muss eine ganze Zahl zwischen ${range.min} und +${range.max} sein`;
  }
  apply(n);
  return undefined;
}

function monochromaticColor(value: string, state: ParseState): string | undefined {
  const text = value.toLowerCase();
  const wc = /(?:wc|warm\s*\/?\s*cool)\s*([+\-−]?\s*\d+)/.exec(text);
  const mg = /(?:mg|magenta\s*\/?\s*green)\s*([+\-−]?\s*\d+)/.exec(text);
  if (!wc && !mg) return 'erwartet z. B. „WC +2 & MG −1“';
  const parsed = [wc, mg].map((match) => (match ? parseNumber(match[1] ?? '') : 0));
  if (parsed.some((n) => n === undefined || Math.abs(n) > RANGES.monochromaticColor.max)) {
    return 'WC und MG müssen zwischen −9 und +9 liegen';
  }
  state.settings.monochromaticColor = { warmCool: parsed[0] ?? 0, magentaGreen: parsed[1] ?? 0 };
  return undefined;
}

/** "+1.5", "−2", "+1,5 (medium hard)", "0" → number; "Normal"/"Standard" → 0. */
export function parseNumber(value: string): number | undefined {
  const text = value.trim().replace('−', '-').replace(/\s+/g, '');
  const match = /^[+-]?\d+(?:[.,]\d+)?/.exec(text);
  if (match) return Number(match[0].replace(',', '.'));
  if (/^(normal|standard|0|off|aus)/i.test(value.trim())) return 0;
  return undefined;
}
