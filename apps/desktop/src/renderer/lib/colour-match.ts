import {
  acceptsMonochromaticColor,
  FILM_SIMULATIONS,
  isMonochrome,
  normalizeSettings,
  RANGES,
  type Effect,
  type FilmSimulation,
  type RecipeSettings,
} from '@frs/domain';
import { lookTransform, type Rgb } from './preview';
import { REFERENCES, signatureOf, type Signature } from './signature';

/*
 * The colour signature, read backwards: you say how skin, sky or shadows should look, and this finds the settings
 * whose signature comes closest. Only what changes colour is searched: the white balance shift, Color, the tone
 * curve, Color Chrome and, for black and white, the monochromatic colour. Grain, sharpness, clarity, dynamic
 * range and the white balance mode stay as they are. Distances are measured in OKLab, where equal steps look equal.
 *
 * It inverts the app's own colour model (see preview.ts), so it finds the direction the camera can take, not a
 * promise of exact colours.
 */

/**
 * A wanted colour counts this much more than a colour that should merely stay as it was. Measured on the starter
 * recipes: at 8 a wish gets about two thirds of the way in hue and saturation, while the other colours move about
 * half as far as at 4 without the lightness rule below.
 */
const WANTED_WEIGHT = 8;
/**
 * How much the brightness of a wanted colour counts against its hue and saturation. For colours brightness is
 * mostly exposure, which a recipe does not carry; chasing it with the tone curve would change the other colours
 * more than this one. Shadows and highlights are the exception: their brightness is what the tone curve is for.
 */
const COLOUR_LIGHTNESS = 0.15;
const lightnessWeight = (index: number): number => {
  const id = REFERENCES[index]?.id;
  return id === 'shadow' || id === 'light' ? 1 : COLOUR_LIGHTNESS;
};
/**
 * A wish closer than this to what the recipe gives already counts as met: half a just noticeable difference in
 * OKLab (CSS Color 4 takes 0.02 for one). A change nobody can see then moves nothing else in the picture. Not more:
 * one step of white balance moves a colour less than a whole difference, and several of them are what a recipe is
 * made of.
 */
export const TOLERANCE = 0.01;
/** Among settings that look the same, the one with fewer steps away from the recipe wins. */
const STEP_COST = 2e-6;
const MAX_PASSES = 6;

/** Perceptual distances in OKLab, for telling the user how close a colour came. */
export const CLOSE = { exact: 0.02, near: 0.045, rough: 0.09 } as const;

type Lab = readonly [number, number, number];

const toLinear = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

/** sRGB (0…1) to OKLab. */
export function oklab([r, g, b]: Rgb): Lab {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const squared = (a: Lab, b: Lab, lightness = 1): number =>
  lightness * (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** How far apart two colours look: 0.02 is about the smallest difference anyone notices side by side. */
export const difference = (a: Rgb, b: Rgb): number => Math.sqrt(squared(oklab(a), oklab(b)));

/** One setting the search may turn, as numbers. */
interface Axis {
  values: readonly number[];
  read: (settings: RecipeSettings) => number;
  write: (settings: RecipeSettings, value: number) => RecipeSettings;
  /** Steps away from the recipe cost this much each. */
  weight: number;
}

const steps = (min: number, max: number, step: number): number[] =>
  Array.from({ length: Math.round((max - min) / step) + 1 }, (_, index) => min + index * step);

const EFFECTS: readonly Effect[] = ['off', 'weak', 'strong'];

const AXES = {
  shiftRed: {
    values: steps(RANGES.whiteBalanceShift.min, RANGES.whiteBalanceShift.max, 1),
    read: (s) => s.whiteBalance.shiftRed,
    write: (s, v) => ({ ...s, whiteBalance: { ...s.whiteBalance, shiftRed: v } }),
    weight: 1,
  },
  shiftBlue: {
    values: steps(RANGES.whiteBalanceShift.min, RANGES.whiteBalanceShift.max, 1),
    read: (s) => s.whiteBalance.shiftBlue,
    write: (s, v) => ({ ...s, whiteBalance: { ...s.whiteBalance, shiftBlue: v } }),
    weight: 1,
  },
  color: {
    values: steps(RANGES.color.min, RANGES.color.max, 1),
    read: (s) => s.color,
    write: (s, v) => ({ ...s, color: v }),
    weight: 1,
  },
  highlight: {
    values: steps(RANGES.tone.min, RANGES.tone.max, RANGES.tone.step),
    read: (s) => s.highlight,
    write: (s, v) => ({ ...s, highlight: v }),
    weight: 2,
  },
  shadow: {
    values: steps(RANGES.tone.min, RANGES.tone.max, RANGES.tone.step),
    read: (s) => s.shadow,
    write: (s, v) => ({ ...s, shadow: v }),
    weight: 2,
  },
  colorChrome: {
    values: [0, 1, 2],
    read: (s) => EFFECTS.indexOf(s.colorChrome),
    write: (s, v) => ({ ...s, colorChrome: EFFECTS[v] ?? 'off' }),
    weight: 1,
  },
  colorChromeBlue: {
    values: [0, 1, 2],
    read: (s) => EFFECTS.indexOf(s.colorChromeBlue),
    write: (s, v) => ({ ...s, colorChromeBlue: EFFECTS[v] ?? 'off' }),
    weight: 1,
  },
  warmCool: {
    values: steps(RANGES.monochromaticColor.min, RANGES.monochromaticColor.max, 1),
    read: (s) => s.monochromaticColor.warmCool,
    write: (s, v) => ({ ...s, monochromaticColor: { ...s.monochromaticColor, warmCool: v } }),
    weight: 0.5,
  },
  magentaGreen: {
    values: steps(RANGES.monochromaticColor.min, RANGES.monochromaticColor.max, 1),
    read: (s) => s.monochromaticColor.magentaGreen,
    write: (s, v) => ({ ...s, monochromaticColor: { ...s.monochromaticColor, magentaGreen: v } }),
    weight: 0.5,
  },
} satisfies Record<string, Axis>;

/** What the search turns for a film: pairs that work together are searched together, the rest one by one. */
function plan(film: FilmSimulation, tonesFree: boolean): { pairs: [Axis, Axis][]; singles: Axis[] } {
  const tones: [Axis, Axis][] = tonesFree ? [[AXES.highlight, AXES.shadow]] : [];
  if (!isMonochrome(film)) {
    return {
      pairs: [[AXES.shiftRed, AXES.shiftBlue], ...tones],
      singles: [AXES.color, AXES.colorChrome, AXES.colorChromeBlue],
    };
  }
  return {
    pairs: acceptsMonochromaticColor(film) ? [[AXES.warmCool, AXES.magentaGreen], ...tones] : tones,
    singles: [],
  };
}

export interface Match {
  settings: RecipeSettings;
  /** What the matched recipe gives for every reference colour. */
  signature: Signature;
  /**
   * For every reference: how far the result lies from the wanted colour (0 where nothing is wanted), measured as
   * the search measures it: for colours mostly hue and saturation, as brightness belongs to the exposure.
   */
  misses: readonly number[];
  /** The weighted error the search minimised, comparable between films for the same wish. */
  error: number;
}

export interface Wish {
  /** Everything the search does not touch comes from here: the recipe as it is now. */
  base: RecipeSettings;
  /**
   * The recipe as it was when colour editing began: colours nobody asked to change stay as it renders them,
   * and steps are counted from it.
   */
  reference: RecipeSettings;
  /** One entry per reference colour (see REFERENCES); undefined where nothing is wanted. */
  wanted: readonly (Rgb | undefined)[];
  /** Search on another film simulation than the base's. */
  film?: FilmSimulation;
}

/** The settings whose colour signature comes closest to the wish. */
export function matchColours({ base, reference, wanted, film = base.filmSimulation }: Wish): Match {
  const kept = signatureOf(reference);
  const targets = REFERENCES.map((_, index) => oklab(wanted[index] ?? kept[index] ?? [0.5, 0.5, 0.5]));
  const lightness = REFERENCES.map((_, index) => (wanted[index] ? lightnessWeight(index) : 1));
  const inputs = REFERENCES.map((entry) => entry.rgb);
  const tonesFree = base.dynamicRangePriority === 'off';
  const { pairs, singles } = plan(film, tonesFree);
  const axes = [...pairs.flat(), ...singles];

  const errorOf = (settings: RecipeSettings): number => {
    const transform = lookTransform(settings);
    let sum = 0;
    for (let index = 0; index < inputs.length; index++) {
      const input = inputs[index];
      const target = targets[index];
      if (!input || !target) continue;
      const off = squared(oklab(transform(input)), target, lightness[index]);
      if (!wanted[index]) {
        sum += off;
        continue;
      }
      const beyond = Math.max(0, Math.sqrt(off) - TOLERANCE);
      sum += WANTED_WEIGHT * beyond * beyond;
    }
    return sum;
  };
  const stepsOf = (settings: RecipeSettings): number =>
    axes.reduce((sum, axis) => sum + axis.weight * Math.abs(axis.read(settings) - axis.read(reference)), 0);
  const costOf = (settings: RecipeSettings): number => errorOf(settings) + STEP_COST * stepsOf(settings);

  // Start from the recipe as it is, on the film asked for.
  let best: RecipeSettings = { ...base, filmSimulation: film };
  let bestCost = costOf(best);
  const consider = (candidate: RecipeSettings): void => {
    const cost = costOf(candidate);
    if (cost < bestCost - 1e-12) {
      best = candidate;
      bestCost = cost;
    }
  };

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = bestCost;
    for (const [first, second] of pairs) {
      const start = best;
      for (const a of first.values)
        for (const b of second.values) consider(second.write(first.write(start, a), b));
    }
    for (const axis of singles) {
      const start = best;
      for (const value of axis.values) consider(axis.write(start, value));
    }
    if (before - bestCost < 1e-10) break;
  }

  const settings = normalizeSettings(best);
  const signature = signatureOf(settings);
  return {
    settings,
    signature,
    misses: signature.map((rgb, index) => {
      const want = wanted[index];
      return want ? missOf(index, rgb, want) : 0;
    }),
    error: errorOf(settings),
  };
}

/**
 * Other film simulations that come clearly closer to the wish than the recipe's own, best first. Only worth
 * asking when the own film misses noticeably.
 */
export function closerFilms(wish: Wish, own: Match, limit = 2): { film: FilmSimulation; match: Match }[] {
  const worst = Math.max(...own.misses);
  if (worst < CLOSE.near) return [];
  return FILM_SIMULATIONS.filter((film) => film !== wish.base.filmSimulation)
    .map((film) => ({ film, match: matchColours({ ...wish, film }) }))
    .filter((entry) => entry.match.error < own.error * 0.6)
    .sort((a, b) => a.match.error - b.match.error)
    .slice(0, limit);
}

/** How far a colour the recipe gives lies from the one wanted for a reference, measured as the search does. */
export const missOf = (index: number, given: Rgb, wanted: Rgb): number =>
  Math.sqrt(squared(oklab(given), oklab(wanted), lightnessWeight(index)));

/** Relative luminance (linear light) of an sRGB colour. */
const luminance = ([r, g, b]: Rgb): number =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

/**
 * The exposure change, in thirds of a stop, that would bring a colour the recipe gives to the brightness wanted;
 * 0 when less than a third. Rounded and limited to ±3 EV, the range of the camera's dial.
 */
export function exposureFor(given: Rgb, wanted: Rgb): number {
  const ratio = (luminance(wanted) + 0.005) / (luminance(given) + 0.005);
  const thirds = Math.round(Math.log2(ratio) * 3);
  return Math.max(-9, Math.min(9, thirds)) / 3;
}

/** "+⅔ EV", "−1⅓ EV". */
export function formatExposure(ev: number): string {
  const thirds = Math.round(Math.abs(ev) * 3);
  const whole = Math.floor(thirds / 3);
  const rest = ['', '⅓', '⅔'][thirds % 3] ?? '';
  const sign = ev > 0 ? '+' : ev < 0 ? '−' : '±';
  return `${sign}${whole > 0 ? String(whole) : rest ? '' : '0'}${rest} EV`;
}

/** How close a colour came; the words are in the tables. */
export function closeness(miss: number): 'exact' | 'near' | 'rough' | 'far' {
  if (miss < CLOSE.exact) return 'exact';
  if (miss < CLOSE.near) return 'near';
  if (miss < CLOSE.rough) return 'rough';
  return 'far';
}
