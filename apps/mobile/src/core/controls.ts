import {
  DYNAMIC_RANGES,
  DYNAMIC_RANGE_PRIORITIES,
  EFFECT_LEVELS,
  FILM_SIMULATIONS,
  GRAIN_SIZES,
  isMonochrome,
  KELVIN,
  normalizeSettings,
  RANGES,
  WHITE_BALANCE_MODES,
  type RecipeSettings,
} from '@frs/domain';
import type { Strings } from '../i18n/strings';
import { FIRST_KELVIN, grain, kelvin, neutral, rowsOf, shift, signed, tint, type RowId } from './describe';
import { stepsOf, toValue, type Range, type Tick } from './scale';

/*
 * The settings of a recipe as someone sets them: a number on a scale, one of a few words, or a point between four
 * colours. The page shows all of them at once and changes one at a time.
 */

export type PlaneId = 'shift' | 'tint';
export type LevelId = 'highlight' | 'shadow' | 'color' | 'sharpness' | 'noiseReduction' | 'clarity';
export type WordsId = Exclude<RowId, PlaneId | LevelId>;
/** A temperature is no setting of its own: it belongs to the white balance. */
export type NumberId = LevelId | 'kelvin';

type Part = Partial<RecipeSettings>;

const LEVELS: Readonly<Record<LevelId, Range>> = {
  highlight: RANGES.tone,
  shadow: RANGES.tone,
  color: RANGES.color,
  sharpness: RANGES.sharpness,
  noiseReduction: RANGES.noiseReduction,
  clarity: RANGES.clarity,
};
/** Coarser than the camera's ten kelvin, so that a finger can set it: the scale a little more so than the two buttons. */
const KELVIN_STEPS: Range = { ...KELVIN, step: 50 };
const KELVIN_SCALE: Range = { ...KELVIN, step: 100 };

const GRAINS = EFFECT_LEVELS.flatMap((strength): RecipeSettings['grain'][] =>
  strength === 'off' ? [{ strength, size: 'small' }] : GRAIN_SIZES.map((size) => ({ strength, size })),
);
/** The priority decides over range, highlights and shadows at once; it stands beside the plain ranges. */
const DYNAMICS: readonly Required<Pick<RecipeSettings, 'dynamicRange' | 'dynamicRangePriority'>>[] = [
  ...DYNAMIC_RANGES.map((dynamicRange) => ({ dynamicRange, dynamicRangePriority: 'off' as const })),
  ...DYNAMIC_RANGE_PRIORITIES.filter((priority) => priority !== 'off').map((dynamicRangePriority) => ({
    dynamicRange: 'auto' as const,
    dynamicRangePriority,
  })),
];

interface Vocabulary {
  /** Every choice, column by column, by its place in the list of the setting. */
  columns: readonly (readonly number[])[];
  /** Which of them a recipe has. */
  of: (settings: RecipeSettings) => number;
  with: (settings: RecipeSettings, choice: number) => Part;
}

const upTo = (count: number): number[] => Array.from({ length: count }, (_, at) => at);
const effect = (id: 'colorChrome' | 'colorChromeBlue'): Vocabulary => ({
  columns: [upTo(EFFECT_LEVELS.length)],
  of: (settings) => EFFECT_LEVELS.indexOf(settings[id]),
  with: (_, choice) => ({ [id]: EFFECT_LEVELS[choice] }),
});
const LIGHTS = upTo(WHITE_BALANCE_MODES.length);
/** What stands on the right: the lamps, the temperature, and what someone has measured. */
const isMeasured = (choice: number): boolean =>
  /^(fluorescent|kelvin|custom)/.test(WHITE_BALANCE_MODES[choice] ?? '');

const VOCABULARIES: Readonly<Record<WordsId, Vocabulary>> = {
  film: {
    columns: [false, true].map((mono) =>
      upTo(FILM_SIMULATIONS.length).filter((choice) => {
        const film = FILM_SIMULATIONS[choice];
        return film !== undefined && isMonochrome(film) === mono;
      }),
    ),
    of: ({ filmSimulation }) => FILM_SIMULATIONS.indexOf(filmSimulation),
    with: (_, choice) => ({ filmSimulation: FILM_SIMULATIONS[choice] }),
  },
  range: {
    columns: [false, true].map((priority) =>
      upTo(DYNAMICS.length).filter(
        (choice) => (DYNAMICS[choice]?.dynamicRangePriority !== 'off') === priority,
      ),
    ),
    of: ({ dynamicRange, dynamicRangePriority }) =>
      DYNAMICS.findIndex((one) =>
        dynamicRangePriority === 'off'
          ? one.dynamicRangePriority === 'off' && one.dynamicRange === dynamicRange
          : one.dynamicRangePriority === dynamicRangePriority,
      ),
    with: (_, choice) => ({ ...DYNAMICS[choice] }),
  },
  grain: {
    columns: [upTo(GRAINS.length)],
    of: ({ grain: { strength, size } }) =>
      GRAINS.findIndex((one) => one.strength === strength && (strength === 'off' || one.size === size)),
    with: (_, choice) => ({ grain: GRAINS[choice] }),
  },
  colorChrome: effect('colorChrome'),
  colorChromeBlue: effect('colorChromeBlue'),
  whiteBalance: {
    columns: [LIGHTS.filter((choice) => !isMeasured(choice)), LIGHTS.filter(isMeasured)],
    of: ({ whiteBalance }) => WHITE_BALANCE_MODES.indexOf(whiteBalance.mode),
    with: ({ whiteBalance }, choice) => {
      const mode = WHITE_BALANCE_MODES[choice] ?? whiteBalance.mode;
      const degrees = mode === 'kelvin' ? { kelvin: whiteBalance.kelvin ?? FIRST_KELVIN } : {};
      return { whiteBalance: { ...whiteBalance, mode, ...degrees } };
    },
  },
};

function wordsOf(id: WordsId, t: Strings): string[] {
  const { films, dynamicRange, priority, effects, whiteBalance } = t.values;
  switch (id) {
    case 'film':
      return FILM_SIMULATIONS.map((film) => t.values.shortFilms[film] ?? films[film]);
    case 'range':
      return DYNAMICS.map((one) =>
        one.dynamicRangePriority === 'off'
          ? dynamicRange[one.dynamicRange]
          : t.values.byPriority(priority[one.dynamicRangePriority]),
      );
    case 'grain':
      return GRAINS.map((one) => grain(one, t));
    case 'whiteBalance':
      return WHITE_BALANCE_MODES.map((mode) => (mode === 'kelvin' ? t.values.byKelvin : whiteBalance[mode]));
    default:
      return EFFECT_LEVELS.map((strength) => effects[strength]);
  }
}

interface Setting {
  id: RowId;
  label: string;
  value: string;
  /** Someone has moved it from where every recipe begins: it is part of what makes this one. */
  touched: boolean;
}
export interface Scaled {
  id: NumberId;
  label: string;
  number: number;
  /** What one tap changes, and what a finger on the scale finds. */
  steps: Range;
  scale: Range;
  /** Where nothing is changed. A temperature has no such place. */
  zero: number | undefined;
}
/** A number: two buttons and a scale. */
export interface Level extends Setting {
  kind: 'number';
  id: LevelId;
  scaled: Scaled;
}
export interface Choice {
  choice: number;
  word: string;
}
/** One of a few words, all of them in sight. */
export interface Words extends Setting {
  kind: 'words';
  id: WordsId;
  columns: Choice[][];
  chosen: number;
  /** The temperature, while the white balance goes by one. */
  scaled?: Scaled;
}
/** Two values at once: a point between four colours. */
export interface Plane extends Setting {
  kind: 'plane';
  id: PlaneId;
  range: Range;
  x: number;
  y: number;
}
export type Control = Level | Words | Plane;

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

const isPlane = (id: RowId): id is PlaneId => id in PLANES;
const isLevel = (id: RowId): id is LevelId => id in LEVELS;

/** The settings of a recipe in the order of the camera's menu. */
export function controlsOf(settings: RecipeSettings, t: Strings): Control[] {
  return rowsOf(settings, t).map(({ id, label, value }): Control => {
    if (isPlane(id)) {
      const { range, of } = PLANES[id];
      const { x, y } = of(settings);
      return { kind: 'plane', id, label, value, touched: x !== 0 || y !== 0, range, x, y };
    }
    if (isLevel(id)) {
      const [number, steps] = [settings[id], LEVELS[id]];
      const scaled: Scaled = { id, label, number, steps, scale: steps, zero: 0 };
      return { kind: 'number', id, label, value, touched: number !== 0, scaled };
    }
    const { columns, of } = VOCABULARIES[id];
    const words = wordsOf(id, t);
    const chosen = of(settings);
    const { whiteBalance } = settings;
    return {
      kind: 'words',
      id,
      label,
      value,
      touched: chosen !== of({ ...settings, ...neutral(id, settings) }),
      columns: columns.map((column) => column.map((choice) => ({ choice, word: words[choice] ?? '' }))),
      chosen,
      ...(id === 'whiteBalance' && whiteBalance.mode === 'kelvin'
        ? {
            scaled: {
              id: 'kelvin',
              label: t.values.settings['whiteBalance.kelvin'],
              number: whiteBalance.kelvin ?? FIRST_KELVIN,
              steps: KELVIN_STEPS,
              scale: KELVIN_SCALE,
              zero: undefined,
            },
          }
        : {}),
    };
  });
}

/** A recipe with another word for one of its settings. */
export function withChoice(settings: RecipeSettings, id: WordsId, choice: number): RecipeSettings {
  return normalizeSettings({ ...settings, ...VOCABULARIES[id].with(settings, choice) });
}
/** A recipe with another number. */
export function withNumber(settings: RecipeSettings, id: NumberId, value: number): RecipeSettings {
  const { whiteBalance } = settings;
  return normalizeSettings({
    ...settings,
    ...(id === 'kelvin' ? { whiteBalance: { ...whiteBalance, kelvin: value } } : { [id]: value }),
  });
}
/** A recipe with another point of a plane. */
export function withPoint(settings: RecipeSettings, id: PlaneId, x: number, y: number): RecipeSettings {
  return normalizeSettings({ ...settings, ...PLANES[id].with(settings, x, y) });
}

export function numberText(id: NumberId, value: number, t: Strings): string {
  return id === 'kelvin' ? kelvin(value, t) : signed(value, t);
}
/** What a point of a plane is called. */
export function pointText(id: PlaneId, x: number, y: number, t: Strings): string {
  return id === 'shift' ? shift({ shiftRed: x, shiftBlue: y }, t) : tint({ warmCool: x, magentaGreen: y }, t);
}

/** Every mark of a scale. */
export function ticksOf({ id, scale }: Pick<Scaled, 'id' | 'scale'>): Tick[] {
  return Array.from({ length: stepsOf(scale) + 1 }, (_, at): Tick => {
    const value = toValue(scale, at);
    if (id === 'kelvin') {
      const thousand = value % 1000 === 0;
      return { value, length: thousand ? 2 : value % 500 === 0 ? 1 : 0, named: thousand };
    }
    const whole = Number.isInteger(value);
    return { value, length: value === 0 ? 2 : whole ? 1 : 0, named: whole };
  });
}
