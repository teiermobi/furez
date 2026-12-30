import { isMonochrome, type FilmSimulation, type RecipeSettings } from '../recipe/schema';

/**
 * How a recipe changes colour: a function from an RGB value to the RGB value the recipe would give it. It is not an
 * emulation of the camera, only a faithful hint of direction: warmer, flatter, deeper, black and white. The desktop
 * app bakes it into a lookup table, the phone app hands its parameters to a shader that does the same sums.
 */

export type Rgb = readonly [number, number, number];

interface Character {
  saturation: number;
  contrast: number;
  shadowTint: Rgb;
  highlightTint: Rgb;
  /** Black-and-white channel weights (filter colour); undefined for colour films. */
  mono?: Rgb;
  /** Extra tint for every tone (sepia). */
  tint?: Rgb;
}

const NONE: Rgb = [0, 0, 0];
const CHARACTERS: Record<FilmSimulation, Character> = {
  provia: { saturation: 1, contrast: 1, shadowTint: NONE, highlightTint: NONE },
  velvia: { saturation: 1.38, contrast: 1.2, shadowTint: [0, 0, 0.01], highlightTint: [0.01, 0, -0.01] },
  astia: { saturation: 1.12, contrast: 0.9, shadowTint: NONE, highlightTint: [0.01, 0.005, 0] },
  realaAce: { saturation: 1.02, contrast: 1.06, shadowTint: NONE, highlightTint: NONE },
  proNegHi: { saturation: 0.92, contrast: 1.05, shadowTint: NONE, highlightTint: [0.01, 0, 0] },
  proNegStd: { saturation: 0.84, contrast: 0.85, shadowTint: [0, 0.005, 0.01], highlightTint: NONE },
  classicChrome: {
    saturation: 0.7,
    contrast: 1.12,
    shadowTint: [0, 0.008, 0.022],
    highlightTint: [0.012, 0.004, -0.012],
  },
  classicNeg: {
    saturation: 0.76,
    contrast: 1.2,
    shadowTint: [-0.03, 0.012, 0.03],
    highlightTint: [0.035, 0.012, -0.03],
  },
  nostalgicNeg: {
    saturation: 0.96,
    contrast: 0.95,
    shadowTint: [0.01, 0, -0.01],
    highlightTint: [0.055, 0.022, -0.05],
  },
  eterna: {
    saturation: 0.62,
    contrast: 0.76,
    shadowTint: [-0.01, 0.012, 0.02],
    highlightTint: [0.01, 0.005, -0.005],
  },
  eternaBleachBypass: { saturation: 0.4, contrast: 1.32, shadowTint: [0, 0.006, 0.012], highlightTint: NONE },
  acros: { saturation: 0, contrast: 1.12, shadowTint: NONE, highlightTint: NONE, mono: [0.3, 0.58, 0.12] },
  acrosYe: { saturation: 0, contrast: 1.15, shadowTint: NONE, highlightTint: NONE, mono: [0.36, 0.56, 0.08] },
  acrosR: { saturation: 0, contrast: 1.2, shadowTint: NONE, highlightTint: NONE, mono: [0.56, 0.4, 0.04] },
  acrosG: { saturation: 0, contrast: 1.12, shadowTint: NONE, highlightTint: NONE, mono: [0.22, 0.7, 0.08] },
  monochrome: { saturation: 0, contrast: 1, shadowTint: NONE, highlightTint: NONE, mono: [0.3, 0.58, 0.12] },
  monochromeYe: {
    saturation: 0,
    contrast: 1.03,
    shadowTint: NONE,
    highlightTint: NONE,
    mono: [0.36, 0.56, 0.08],
  },
  monochromeR: {
    saturation: 0,
    contrast: 1.08,
    shadowTint: NONE,
    highlightTint: NONE,
    mono: [0.56, 0.4, 0.04],
  },
  monochromeG: { saturation: 0, contrast: 1, shadowTint: NONE, highlightTint: NONE, mono: [0.22, 0.7, 0.08] },
  sepia: {
    saturation: 0,
    contrast: 0.96,
    shadowTint: NONE,
    highlightTint: NONE,
    mono: [0.3, 0.58, 0.12],
    tint: [0.07, 0.025, -0.07],
  },
};

const WB_WARMTH: Record<RecipeSettings['whiteBalance']['mode'], number> = {
  auto: 0,
  autoWhitePriority: -0.02,
  autoAmbiencePriority: 0.03,
  daylight: 0.01,
  shade: 0.05,
  fluorescent1: -0.06,
  fluorescent2: -0.04,
  fluorescent3: -0.02,
  incandescent: -0.14,
  underwater: 0.08,
  kelvin: 0,
  custom1: 0,
  custom2: 0,
  custom3: 0,
};
const KELVIN_NEUTRAL = 5500;
const SHIFT_STEP = 0.013;
const TONE_STEP = 0.075;
/**
 * The preview is a hint, not an emulation: film character is drawn a little stronger than measured, so two films
 * can be told apart at thumbnail size.
 */
const EXPRESSION = 1.25;
const express = (factor: number): number => 1 + (factor - 1) * EXPRESSION;

const luma = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/** A recipe reduced to the numbers its colours are worked out from. */
export interface LookParameters {
  mono: boolean;
  /** Channel weights of a black-and-white film, adding up to 1. */
  monoWeights: Rgb;
  /** Added to each channel first, and less where the photo is dark: scene light and white balance shift. */
  whiteBalance: Rgb;
  saturation: number;
  /** How much deeper saturated colours get, and blue ones on top. */
  chromeDepth: number;
  blueDepth: number;
  contrast: number;
  highlight: number;
  shadow: number;
  /** What is left of the tones above the shoulder: the dynamic range. */
  compress: number;
  shadowTint: Rgb;
  highlightTint: Rgb;
  /** Added to each channel last: sepia and Monochromatic Color. */
  tint: Rgb;
}

const scaled = ([r, g, b]: Rgb, factor: number): Rgb => [r * factor, g * factor, b * factor];

export function lookParameters(settings: RecipeSettings): LookParameters {
  const character = CHARACTERS[settings.filmSimulation];
  const mono = isMonochrome(settings.filmSimulation);
  const wb = settings.whiteBalance;
  const warmth =
    WB_WARMTH[wb.mode] +
    (wb.mode === 'kelvin' && wb.kelvin ? ((wb.kelvin - KELVIN_NEUTRAL) / 2500) * 0.07 : 0);
  const priority = settings.dynamicRangePriority !== 'off';
  const mc =
    mono && settings.filmSimulation !== 'sepia'
      ? settings.monochromaticColor
      : { warmCool: 0, magentaGreen: 0 };
  const tint = character.tint ?? NONE;
  const weights = character.mono ?? NONE;
  return {
    mono,
    monoWeights: scaled(weights, 1 / (weights[0] + weights[1] + weights[2] || 1)),
    whiteBalance: [
      warmth + wb.shiftRed * SHIFT_STEP,
      (wb.mode === 'fluorescent1' || wb.mode === 'fluorescent2' ? 0.02 : 0) -
        (wb.shiftRed + wb.shiftBlue) * 0.002,
      -warmth + wb.shiftBlue * SHIFT_STEP,
    ],
    saturation: express(character.saturation) * (1 + settings.color * 0.085),
    chromeDepth: settings.colorChrome === 'strong' ? 0.07 : settings.colorChrome === 'weak' ? 0.035 : 0,
    blueDepth: settings.colorChromeBlue === 'strong' ? 0.08 : settings.colorChromeBlue === 'weak' ? 0.04 : 0,
    contrast: express(character.contrast) * (1 + settings.clarity * 0.015),
    highlight: (priority ? -1 : settings.highlight) * TONE_STEP,
    shadow: (priority ? -1 : settings.shadow) * TONE_STEP,
    compress:
      settings.dynamicRange === 'dr400' || priority ? 0.82 : settings.dynamicRange === 'dr200' ? 0.9 : 1,
    shadowTint: scaled(character.shadowTint, EXPRESSION),
    highlightTint: scaled(character.highlightTint, EXPRESSION),
    tint: [
      tint[0] + mc.warmCool * 0.008 - mc.magentaGreen * 0.004,
      tint[1] + mc.magentaGreen * 0.008,
      tint[2] - mc.warmCool * 0.008 - mc.magentaGreen * 0.004,
    ],
  };
}

/** Below this brightness the white balance fades out towards black, which has no colour. */
const DARK = 0.25;
/** Colours are lifted this many times at most. What is missing then is added as neutral light. */
const FURTHEST = 2.5;

export type LookTransform = (input: Rgb) => Rgb;

/** The phone app's shader (apps/mobile/src/look/shader.ts) repeats these steps; a test compares the two. */
export function applyLook(look: LookParameters, input: Rgb): Rgb {
  // White balance: the scene light, then the shift. Like the gain it is, it leaves black alone.
  const lit = Math.min(1, luma(input) / DARK);
  let r = input[0] + look.whiteBalance[0] * lit;
  let g = input[1] + look.whiteBalance[1] * lit;
  let b = input[2] + look.whiteBalance[2] * lit;

  // Color Chrome: saturated colours get deeper, the more saturated the deeper.
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  if (!look.mono && chroma > 0.08) {
    const weight = Math.min(1, (chroma - 0.08) / 0.3);
    const depth = (look.chromeDepth + (b > r && b > g ? look.blueDepth : 0)) * weight;
    r *= 1 - depth;
    g *= 1 - depth;
    b *= 1 - depth * 0.6;
  }

  let l = luma([r, g, b]);
  if (look.mono) {
    l = r * look.monoWeights[0] + g * look.monoWeights[1] + b * look.monoWeights[2];
    [r, g, b] = [l, l, l];
  } else {
    [r, g, b] = [l + (r - l) * look.saturation, l + (g - l) * look.saturation, l + (b - l) * look.saturation];
  }

  // Tone curve: film contrast around mid grey, then highlight and shadow tone, then dynamic range.
  let target = 0.5 + (l - 0.5) * look.contrast;
  if (target > 0.5) target += (target - 0.5) * look.highlight;
  else target -= (0.5 - target) * look.shadow;
  if (target > 0.68) target = 0.68 + (target - 0.68) * look.compress;
  target = clamp(target);
  // Lifted shadows would show the last traces of colour in black as blotches.
  const scale = l > 0.001 ? Math.min(target / l, FURTHEST) : FURTHEST;
  const lift = target - l * scale;

  // Split toning of the film, then sepia and monochromatic colour.
  const shadowWeight = clamp((0.5 - target) * 2);
  const highlightWeight = clamp((target - 0.5) * 2);
  const tone = (value: number, channel: 0 | 1 | 2): number =>
    clamp(
      value * scale +
        lift +
        look.shadowTint[channel] * shadowWeight +
        look.highlightTint[channel] * highlightWeight +
        look.tint[channel],
    );
  return [tone(r, 0), tone(g, 1), tone(b, 2)];
}

export function lookTransform(settings: RecipeSettings): LookTransform {
  const look = lookParameters(settings);
  return (input) => applyLook(look, input);
}

/** Grain as the renderer draws it: strength in tonal units, cell size in device pixels at full size. */
export function grainOf(settings: RecipeSettings): { amount: number; size: number } {
  if (settings.grain.strength === 'off') return { amount: 0, size: 1 };
  return {
    amount: settings.grain.strength === 'strong' ? 0.09 : 0.05,
    size: settings.grain.size === 'large' ? 2 : 1,
  };
}
