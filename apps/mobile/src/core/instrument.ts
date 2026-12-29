import {
  DYNAMIC_RANGES,
  DYNAMIC_RANGE_PRIORITIES,
  EFFECT_LEVELS,
  FILM_SIMULATIONS,
  GRAIN_SIZES,
  KELVIN,
  normalizeSettings,
  RANGES,
  WHITE_BALANCE_MODES,
  type RecipeSettings,
} from '@frs/domain';
import type { Strings } from '../i18n/strings';
import { FIRST_KELVIN, grain, kelvin, neutral, rowsOf, shift, signed, tint, type RowId } from './describe';
import { stepsOf, toValue, type Range } from './scale';

/*
 * A recipe is set as on the camera, with two dials: one goes from setting to setting, the other one turns the value.
 * For the second one every value is a stop on a band, whether it is a number or a word: `place` is where the band
 * stands, 1.4 is the second stop and almost half of the way to the third.
 */

/** Two values at once, on a plane: how far the light is moved from where it is, and the tint of a black-and-white film. */
export type PlaneId = 'shift' | 'tint';
export type BandId = Exclude<RowId, PlaneId>;

type Part = Partial<RecipeSettings>;

interface Named {
  /** How many stops there are. */
  count: number;
  /** The place of a recipe on the band. */
  of: (settings: RecipeSettings) => number;
  /** What a stop changes. */
  with: (settings: RecipeSettings, stop: number) => Part;
}
interface Scaled extends Named {
  range: Range;
}

/** Coarser than the camera's ten kelvin, so that a finger can set it. */
const KELVIN_SCALE: Range = { ...KELVIN, step: 50 };

const GRAINS = EFFECT_LEVELS.flatMap((strength): RecipeSettings['grain'][] =>
  strength === 'off' ? [{ strength, size: 'small' }] : GRAIN_SIZES.map((size) => ({ strength, size })),
);
/** The priority decides over range, highlights and shadows at once; it stands behind the plain ranges. */
const RANGE_STOPS: readonly Required<Pick<RecipeSettings, 'dynamicRange' | 'dynamicRangePriority'>>[] = [
  ...DYNAMIC_RANGES.map((dynamicRange) => ({ dynamicRange, dynamicRangePriority: 'off' as const })),
  ...DYNAMIC_RANGE_PRIORITIES.filter((priority) => priority !== 'off').map((dynamicRangePriority) => ({
    dynamicRange: 'auto' as const,
    dynamicRangePriority,
  })),
];

function scaled(
  range: Range,
  of: (settings: RecipeSettings) => number,
  put: (settings: RecipeSettings, value: number) => Part,
): Scaled {
  return {
    range,
    count: stepsOf(range) + 1,
    // Not rounded: a temperature from elsewhere may lie between two stops, and stays there until someone turns it.
    of: (settings) => (of(settings) - range.min) / range.step,
    with: (settings, stop) => put(settings, toValue(range, stop)),
  };
}
const level = (
  id: 'highlight' | 'shadow' | 'color' | 'sharpness' | 'noiseReduction' | 'clarity',
  range: Range,
): Scaled =>
  scaled(
    range,
    (settings) => settings[id],
    (_, value) => ({ [id]: value }),
  );
const effect = (id: 'colorChrome' | 'colorChromeBlue'): Named => ({
  count: EFFECT_LEVELS.length,
  of: (settings) => EFFECT_LEVELS.indexOf(settings[id]),
  with: (_, stop) => ({ [id]: EFFECT_LEVELS[stop] }),
});

const SCALES = {
  kelvin: scaled(
    KELVIN_SCALE,
    ({ whiteBalance }) => whiteBalance.kelvin ?? FIRST_KELVIN,
    ({ whiteBalance }, kelvin) => ({ whiteBalance: { ...whiteBalance, kelvin } }),
  ),
  highlight: level('highlight', RANGES.tone),
  shadow: level('shadow', RANGES.tone),
  color: level('color', RANGES.color),
  sharpness: level('sharpness', RANGES.sharpness),
  noiseReduction: level('noiseReduction', RANGES.noiseReduction),
  clarity: level('clarity', RANGES.clarity),
} as const satisfies Partial<Record<BandId, Scaled>>;

const BANDS: Readonly<Record<BandId, Named>> = {
  ...SCALES,
  film: {
    count: FILM_SIMULATIONS.length,
    of: ({ filmSimulation }) => FILM_SIMULATIONS.indexOf(filmSimulation),
    with: (_, stop) => ({ filmSimulation: FILM_SIMULATIONS[stop] }),
  },
  range: {
    count: RANGE_STOPS.length,
    of: ({ dynamicRange, dynamicRangePriority }) =>
      RANGE_STOPS.findIndex((stop) =>
        dynamicRangePriority === 'off'
          ? stop.dynamicRangePriority === 'off' && stop.dynamicRange === dynamicRange
          : stop.dynamicRangePriority === dynamicRangePriority,
      ),
    with: (_, stop) => ({ ...RANGE_STOPS[stop] }),
  },
  grain: {
    count: GRAINS.length,
    of: ({ grain: { strength, size } }) =>
      GRAINS.findIndex((one) => one.strength === strength && (strength === 'off' || one.size === size)),
    with: (_, stop) => ({ grain: GRAINS[stop] }),
  },
  colorChrome: effect('colorChrome'),
  colorChromeBlue: effect('colorChromeBlue'),
  whiteBalance: {
    count: WHITE_BALANCE_MODES.length,
    of: ({ whiteBalance }) => WHITE_BALANCE_MODES.indexOf(whiteBalance.mode),
    with: ({ whiteBalance }, stop) => {
      const mode = WHITE_BALANCE_MODES[stop] ?? whiteBalance.mode;
      const degrees = mode === 'kelvin' ? { kelvin: whiteBalance.kelvin ?? FIRST_KELVIN } : {};
      return { whiteBalance: { ...whiteBalance, mode, ...degrees } };
    },
  },
};

/** What stands on a band of words; a band of ticks has none. */
export function wordsOf(id: BandId, t: Strings): string[] | undefined {
  const { films, dynamicRange, priority, effects, whiteBalance } = t.values;
  switch (id) {
    case 'film':
      return FILM_SIMULATIONS.map((film) => films[film]);
    case 'range':
      return RANGE_STOPS.map((stop) =>
        stop.dynamicRangePriority === 'off'
          ? dynamicRange[stop.dynamicRange]
          : t.values.byPriority(priority[stop.dynamicRangePriority]),
      );
    case 'grain':
      return GRAINS.map((one) => grain(one, t));
    case 'colorChrome':
    case 'colorChromeBlue':
      return EFFECT_LEVELS.map((strength) => effects[strength]);
    case 'whiteBalance':
      return WHITE_BALANCE_MODES.map((mode) => (mode === 'kelvin' ? t.values.byKelvin : whiteBalance[mode]));
    default:
      return undefined;
  }
}

interface Setting {
  id: RowId;
  label: string;
  value: string;
  /** Someone has moved it from where every recipe begins: it is part of what makes this one. */
  touched: boolean;
}
/** A band of ticks. */
export interface Ticks extends Setting {
  kind: 'ticks';
  id: BandId;
  count: number;
  place: number;
  /** The stop where nothing is changed. */
  zero: number;
}
/** A band of words. */
export interface Words extends Setting {
  kind: 'words';
  id: BandId;
  count: number;
  place: number;
  zero: number;
}
/** A plane of two values. */
export interface Plane extends Setting {
  kind: 'plane';
  id: PlaneId;
  range: Range;
  x: number;
  y: number;
}
export type Control = Ticks | Words | Plane;

const PLANES: Readonly<
  Record<
    PlaneId,
    {
      range: Range;
      of: (settings: RecipeSettings) => { x: number; y: number };
      with: (settings: RecipeSettings, x: number, y: number) => Part;
    }
  >
> = {
  shift: {
    range: RANGES.whiteBalanceShift,
    of: ({ whiteBalance }) => ({ x: whiteBalance.shiftRed, y: whiteBalance.shiftBlue }),
    with: ({ whiteBalance }, shiftRed, shiftBlue) => ({
      whiteBalance: { ...whiteBalance, shiftRed, shiftBlue },
    }),
  },
  tint: {
    range: RANGES.monochromaticColor,
    of: ({ monochromaticColor }) => ({ x: monochromaticColor.warmCool, y: monochromaticColor.magentaGreen }),
    with: (_, warmCool, magentaGreen) => ({ monochromaticColor: { warmCool, magentaGreen } }),
  },
};

const isPlane = (id: RowId): id is PlaneId => id === 'shift' || id === 'tint';
const isScale = (id: BandId): id is keyof typeof SCALES => id in SCALES;

/** The settings of a recipe in the order of the camera's menu, each with the place its value stands at. */
export function controlsOf(settings: RecipeSettings, t: Strings): Control[] {
  return rowsOf(settings, t).map(({ id, label, value }): Control => {
    if (isPlane(id)) {
      const { range, of } = PLANES[id];
      const { x, y } = of(settings);
      return { kind: 'plane', id, label, value, touched: x !== 0 || y !== 0, range, x, y };
    }
    const band = BANDS[id];
    const place = band.of(settings);
    const zero = band.of({ ...settings, ...neutral(id, settings) });
    const common = { id, label, value, place, zero, touched: place !== zero };
    return isScale(id)
      ? { ...common, kind: 'ticks', count: band.count }
      : { ...common, kind: 'words', count: band.count };
  });
}

/** A recipe with another stop of one band under the mark. */
export function atStop(settings: RecipeSettings, id: BandId, stop: number): RecipeSettings {
  return normalizeSettings({ ...settings, ...BANDS[id].with(settings, stop) });
}
/** A recipe with another point of a plane. */
export function atPoint(settings: RecipeSettings, id: PlaneId, x: number, y: number): RecipeSettings {
  return normalizeSettings({ ...settings, ...PLANES[id].with(settings, x, y) });
}

/** Recipes along a band, every `stride`-th: what the photo shows while it turns. */
export function along(settings: RecipeSettings, id: BandId, stride = 1): RecipeSettings[] {
  const length = Math.floor((BANDS[id].count - 1) / stride) + 1;
  return Array.from({ length }, (_, at) => atStop(settings, id, at * stride));
}

/** What a stop of a scale is called. */
export function stopText(id: BandId, stop: number, t: Strings): string {
  if (!isScale(id)) return wordsOf(id, t)?.[stop] ?? '';
  const value = toValue(SCALES[id].range, stop);
  return id === 'kelvin' ? kelvin(value, t) : signed(value, t);
}
/** What a point of a plane is called. */
export function pointText(id: PlaneId, x: number, y: number, t: Strings): string {
  return id === 'shift' ? shift({ shiftRed: x, shiftBlue: y }, t) : tint({ warmCool: x, magentaGreen: y }, t);
}

/** How much longer than the others a tick is: 0 is none, 1 a little, 2 the longest. */
export function lengthOf(id: BandId, stop: number): 0 | 1 | 2 | undefined {
  if (!isScale(id)) return 0;
  const { range } = SCALES[id];
  const value = toValue(range, stop);
  if (id === 'kelvin')
    return value % 1000 === 0 ? 2 : value % 500 === 0 ? 1 : value % 100 === 0 ? 0 : undefined;
  return value === 0 ? 2 : Number.isInteger(value) && !Number.isInteger(range.step) ? 1 : 0;
}

/*
 * Words are of different lengths, so their stops are not evenly spread. `stops` are the distances of all of them from
 * the first one.
 */

/** The place on the band when it has been pulled so far. Beyond both ends it goes on at the pace of the last stop. */
export function placeAt(stops: readonly number[], offset: number): number {
  'worklet';
  const last = stops.length - 1;
  if (last < 1) return 0;
  let from = 0;
  while (from < last - 1 && offset >= (stops[from + 1] ?? 0)) from += 1;
  const here = stops[from] ?? 0;
  return from + (offset - here) / ((stops[from + 1] ?? here + 1) - here);
}

/** How far the band has been pulled when it stands at a place. */
export function offsetAt(stops: readonly number[], place: number): number {
  'worklet';
  const last = stops.length - 1;
  if (last < 1) return 0;
  const from = Math.min(last - 1, Math.max(0, Math.floor(place)));
  const here = stops[from] ?? 0;
  return here + (place - from) * ((stops[from + 1] ?? here) - here);
}

/** What lies at a place in a row of numbers, straight from one to the next. */
export function between(values: readonly number[], place: number): number {
  'worklet';
  const inside = Math.min(values.length - 1, Math.max(0, place));
  const from = Math.floor(inside);
  const here = values[from] ?? 0;
  return here + ((values[from + 1] ?? here) - here) * (inside - from);
}

/** From the middle of one stop to the next the one before is chosen for the first half, the other for the second. */
export function chosenness(stop: number, place: number): number {
  'worklet';
  // Quick, but not a switch: both share the moment right between them, so that one is always lit.
  return Math.min(1, Math.max(0, 0.5 + (0.5 - Math.abs(place - stop)) / 0.16));
}

/** Stops of words `gap` apart from each other: from the middle of the first word to the middle of each. */
export function stopsOf(widths: readonly number[], gap: number): number[] {
  const stops: number[] = [];
  let at = 0;
  widths.forEach((width, index) => {
    if (index > 0) at += (widths[index - 1] ?? 0) / 2 + gap + width / 2;
    stops.push(at);
  });
  return stops;
}
