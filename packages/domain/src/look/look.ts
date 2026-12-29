import { FILM_NAMES } from '../recipe/labels';
import { DEFAULT_SETTINGS, normalizeSettings } from '../recipe/recipe';
import { RANGES, type Advice, type Effect, type FilmSimulation, type RecipeSettings } from '../recipe/schema';

/**
 * "Make me a recipe that looks like this photo", without a network: measure tone and colour of reference images
 * and map them to the camera's controls. The mapping is a heuristic, written down here so it can be tested and
 * tuned; it never claims more than it measured (see `reasons`).
 */

/** Measurements of one image or the mean of several. All values are 0…1 unless noted. */
export interface LookStats {
  /** Mean luminance. */
  meanLuma: number;
  /** Luminance percentiles. */
  p02: number;
  p50: number;
  p98: number;
  /** Share of pixels darker than SHADOW_LUMA and brighter than HIGHLIGHT_LUMA. */
  shadowShare: number;
  highlightShare: number;
  /** Mean and 90th percentile of chroma (max − min channel). */
  meanChroma: number;
  p90Chroma: number;
  /** Warm (+) or cool (−) cast in the midtones, mean of (R − B), −1…1. */
  warmth: number;
  /** Green (+) or magenta (−) cast in the midtones, mean of G − (R + B) / 2, −1…1. */
  tint: number;
  /** Warmth of the shadows minus warmth of the highlights: negative for teal shadows under warm highlights. */
  splitTone: number;
  /** Mean absolute difference between neighbouring pixels: local contrast and texture. */
  texture: number;
  /** Share of strongly saturated blue pixels (sky, water). */
  blueShare: number;
  /** Number of images averaged. */
  samples: number;
}

/** Thresholds of the measurement: tuned on Fuji X Weekly style sample images. */
const SHADOW_LUMA = 0.15;
const HIGHLIGHT_LUMA = 0.88;
const MIDTONE = { min: 0.2, max: 0.8 } as const;
const STRONG_CHROMA = 0.35;
/** Rec. 709 luma weights. */
const LUMA = { r: 0.2126, g: 0.7152, b: 0.0722 } as const;
const CHANNEL_MAX = 255;
const RGBA = 4;
const HISTOGRAM_BINS = 256;

/** Stats from RGBA pixels (canvas `ImageData.data`). Fully transparent pixels are skipped. */
export function measureLook(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): LookStats {
  const lumaHistogram = new Uint32Array(HISTOGRAM_BINS);
  const chromaHistogram = new Uint32Array(HISTOGRAM_BINS);
  let count = 0;
  let lumaSum = 0;
  let chromaSum = 0;
  let shadows = 0;
  let highlights = 0;
  let blue = 0;
  const mid = { warmth: 0, tint: 0, count: 0 };
  const shadowWarmth = { sum: 0, count: 0 };
  const highlightWarmth = { sum: 0, count: 0 };
  let textureSum = 0;
  let textureCount = 0;

  const lumaAt = (index: number): number =>
    ((pixels[index] ?? 0) * LUMA.r + (pixels[index + 1] ?? 0) * LUMA.g + (pixels[index + 2] ?? 0) * LUMA.b) /
    CHANNEL_MAX;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * RGBA;
      if (pixels[index + 3] === 0) continue;
      const r = (pixels[index] ?? 0) / CHANNEL_MAX;
      const g = (pixels[index + 1] ?? 0) / CHANNEL_MAX;
      const b = (pixels[index + 2] ?? 0) / CHANNEL_MAX;
      const luma = r * LUMA.r + g * LUMA.g + b * LUMA.b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      count++;
      lumaSum += luma;
      chromaSum += chroma;
      count1(lumaHistogram, luma);
      count1(chromaHistogram, chroma);
      if (luma < SHADOW_LUMA) {
        shadows++;
        shadowWarmth.sum += r - b;
        shadowWarmth.count++;
      } else if (luma > HIGHLIGHT_LUMA) {
        highlights++;
        highlightWarmth.sum += r - b;
        highlightWarmth.count++;
      }
      if (luma >= MIDTONE.min && luma <= MIDTONE.max) {
        mid.warmth += r - b;
        mid.tint += g - (r + b) / 2;
        mid.count++;
      }
      if (b > r && b > g && chroma > STRONG_CHROMA) blue++;
      if (x + 1 < width) {
        textureSum += Math.abs(luma - lumaAt(index + RGBA));
        textureCount++;
      }
    }
  }

  const safe = Math.max(count, 1);
  const mean = (part: { sum: number; count: number }): number =>
    part.count === 0 ? 0 : part.sum / part.count;
  return {
    meanLuma: lumaSum / safe,
    p02: percentile(lumaHistogram, count, 0.02),
    p50: percentile(lumaHistogram, count, 0.5),
    p98: percentile(lumaHistogram, count, 0.98),
    shadowShare: shadows / safe,
    highlightShare: highlights / safe,
    meanChroma: chromaSum / safe,
    p90Chroma: percentile(chromaHistogram, count, 0.9),
    warmth: mid.count === 0 ? 0 : mid.warmth / mid.count,
    tint: mid.count === 0 ? 0 : mid.tint / mid.count,
    splitTone: mean(shadowWarmth) - mean(highlightWarmth),
    texture: textureCount === 0 ? 0 : textureSum / textureCount,
    blueShare: blue / safe,
    samples: count === 0 ? 0 : 1,
  };
}

function count1(histogram: Uint32Array, value: number): void {
  const bin = Math.min(HISTOGRAM_BINS - 1, Math.round(value * (HISTOGRAM_BINS - 1)));
  histogram[bin] = (histogram[bin] ?? 0) + 1;
}

function percentile(histogram: Uint32Array, total: number, fraction: number): number {
  if (total === 0) return 0;
  const target = total * fraction;
  let seen = 0;
  for (let bin = 0; bin < histogram.length; bin++) {
    seen += histogram[bin] ?? 0;
    if (seen >= target) return bin / (histogram.length - 1);
  }
  return 1;
}

/** Mean of several images' stats, each image weighted equally. */
export function combineLooks(looks: readonly LookStats[]): LookStats | undefined {
  const usable = looks.filter((look) => look.samples > 0);
  const first = usable[0];
  if (!first) return undefined;
  const keys = Object.keys(first) as (keyof LookStats)[];
  const combined = { ...first };
  for (const key of keys) {
    combined[key] = usable.reduce((sum, look) => sum + look[key], 0) / usable.length;
  }
  combined.samples = usable.length;
  return combined;
}

export interface LookSuggestion {
  settings: RecipeSettings;
  advice: Advice;
  /** Why each choice was made, in German, for the person to read. */
  reasons: string[];
  /** A name for the new recipe. */
  name: string;
}

/** Character of a film simulation as the heuristic sees it: base saturation and contrast, −1…1. */
interface FilmCharacter {
  film: FilmSimulation;
  saturation: number;
  contrast: number;
  warmth: number;
  name: string;
}

const FILM_CHARACTERS: readonly FilmCharacter[] = [
  { film: 'velvia', saturation: 1, contrast: 0.7, warmth: 0.1, name: 'Satte Farben' },
  { film: 'provia', saturation: 0.3, contrast: 0.2, warmth: 0, name: 'Natürlich' },
  { film: 'astia', saturation: 0.4, contrast: -0.3, warmth: 0.1, name: 'Weich und farbig' },
  { film: 'realaAce', saturation: 0.1, contrast: 0.3, warmth: 0, name: 'Klar und ehrlich' },
  { film: 'proNegStd', saturation: -0.3, contrast: -0.6, warmth: 0, name: 'Sanfte Haut' },
  { film: 'proNegHi', saturation: -0.1, contrast: 0.1, warmth: 0, name: 'Studio' },
  { film: 'classicChrome', saturation: -0.5, contrast: 0.3, warmth: -0.1, name: 'Reportage' },
  { film: 'classicNeg', saturation: -0.4, contrast: 0.7, warmth: 0.1, name: 'Negativfilm' },
  { film: 'nostalgicNeg', saturation: -0.1, contrast: -0.1, warmth: 0.6, name: 'Bernstein' },
  { film: 'eterna', saturation: -0.6, contrast: -0.7, warmth: 0, name: 'Kino' },
  { film: 'eternaBleachBypass', saturation: -0.9, contrast: 0.8, warmth: -0.1, name: 'Bleach Bypass' },
];

/** Image measurements on the scale of the film characters: neutral photo ≈ 0. */
const NEUTRAL = { chroma: 0.22, chromaSpan: 0.14, contrast: 0.78, contrastSpan: 0.18 } as const;
const MONOCHROME_CHROMA = 0.035;
const WARMTH_PER_SHIFT = 0.018;
const TINT_PER_SHIFT = 0.02;

/** Recipe settings that reproduce the measured look as closely as the camera allows. */
export function recipeFromLook(look: LookStats): LookSuggestion {
  const reasons: string[] = [];
  const settings: RecipeSettings = structuredClone(DEFAULT_SETTINGS);
  const advice: Advice = {};
  const contrast = clamp((look.p98 - look.p02 - NEUTRAL.contrast) / NEUTRAL.contrastSpan, -1, 1);
  const saturation = clamp((look.meanChroma - NEUTRAL.chroma) / NEUTRAL.chromaSpan, -1, 1);
  let name: string;

  if (look.p90Chroma < MONOCHROME_CHROMA * 2 && look.meanChroma < MONOCHROME_CHROMA) {
    const warmthSteps = Math.round(look.warmth / WARMTH_PER_SHIFT);
    if (warmthSteps >= 4) {
      settings.filmSimulation = 'sepia';
      reasons.push('Schwarzweiß mit deutlich warmem Ton → Sepia.');
      name = 'Sepia';
    } else {
      settings.filmSimulation = contrast > 0.4 ? 'acrosR' : contrast > -0.2 ? 'acrosYe' : 'acros';
      settings.monochromaticColor.warmCool = clampStep(warmthSteps, RANGES.monochromaticColor);
      settings.monochromaticColor.magentaGreen = clampStep(
        Math.round(look.tint / TINT_PER_SHIFT),
        RANGES.monochromaticColor,
      );
      reasons.push(
        `Schwarzweiß, ${contrast > 0.4 ? 'kräftiger Kontrast → Acros mit Rotfilter' : contrast > -0.2 ? 'mittlerer Kontrast → Acros mit Gelbfilter' : 'weicher Kontrast → Acros'}.`,
      );
      if (settings.monochromaticColor.warmCool !== 0) {
        reasons.push(
          `Leichte Tönung erkannt → Monochrom-Farbe ${signed(settings.monochromaticColor.warmCool)}.`,
        );
      }
      name = contrast > 0.4 ? 'Harte Körnung' : 'Silber';
    }
    settings.grain = {
      strength: look.texture > 0.06 ? 'strong' : 'weak',
      size: look.texture > 0.08 ? 'large' : 'small',
    };
  } else {
    const character = closestFilm(saturation, contrast, look.warmth / (WARMTH_PER_SHIFT * 6));
    settings.filmSimulation = character.film;
    name = character.name;
    reasons.push(
      `Farbe ${describe(saturation, 'gedämpft', 'kräftig')}, Kontrast ${describe(contrast, 'weich', 'hart')} → ${character.name} (${FILM_NAMES[character.film]}).`,
    );
    settings.color = clampStep(Math.round((saturation - character.saturation) * 3), RANGES.color);
    if (settings.color !== 0) reasons.push(`Sättigung angeglichen → Farbe ${signed(settings.color)}.`);

    const deepColour = look.p90Chroma > 0.45;
    settings.colorChrome = deepColour ? 'strong' : saturation < -0.3 ? 'weak' : 'off';
    settings.colorChromeBlue = look.blueShare > 0.08 ? 'strong' : look.blueShare > 0.02 ? 'weak' : 'off';
    if (settings.colorChrome !== 'off')
      reasons.push(`Tiefe Farbtöne → Color Chrome ${effectName(settings.colorChrome)}.`);
    if (settings.colorChromeBlue !== 'off') reasons.push('Viel Blau im Bild → Color Chrome FX Blau.');

    const residualWarmth = look.warmth - character.warmth * WARMTH_PER_SHIFT * 3;
    const warm = Math.round(residualWarmth / WARMTH_PER_SHIFT);
    const tint = Math.round(look.tint / TINT_PER_SHIFT);
    settings.whiteBalance = {
      mode: 'auto',
      shiftRed: clampStep(warm - Math.round(tint / 2), RANGES.whiteBalanceShift),
      shiftBlue: clampStep(-warm - Math.round(tint / 2), RANGES.whiteBalanceShift),
    };
    if (settings.whiteBalance.shiftRed !== 0 || settings.whiteBalance.shiftBlue !== 0) {
      reasons.push(
        `${warm > 0 ? 'Warmer' : warm < 0 ? 'Kühler' : 'Getönter'} Bildton → Weißabgleich-Verschiebung R ${signed(settings.whiteBalance.shiftRed)}, B ${signed(settings.whiteBalance.shiftBlue)}.`,
      );
    }
    if (look.splitTone < -0.06)
      reasons.push('Kühle Schatten unter warmen Lichtern: das liegt in Classic Negative und Eterna.');
    settings.grain =
      look.texture > 0.07
        ? { strength: 'strong', size: 'large' }
        : look.texture > 0.045
          ? { strength: 'weak', size: 'small' }
          : { strength: 'off', size: 'small' };
  }
  if (settings.grain.strength !== 'off')
    reasons.push(`Sichtbare Struktur → Körnung ${effectName(settings.grain.strength)}.`);

  // Tone curve: deep blacks → harder shadows; lifted blacks → softer. Clipped highlights → harder highlights.
  settings.shadow = halfStep(
    look.p02 < 0.02 ? 1 + contrast : look.p02 > 0.08 ? -1 - (look.p02 - 0.08) * 10 : contrast,
  );
  settings.highlight = halfStep(
    look.highlightShare > 0.08 ? 0.5 + contrast / 2 : look.p98 < 0.85 ? -1.5 : contrast / 2,
  );
  if (settings.shadow !== 0)
    reasons.push(
      `Schatten ${settings.shadow > 0 ? 'tief' : 'angehoben'} → Schatten ${signed(settings.shadow)}.`,
    );
  if (settings.highlight !== 0)
    reasons.push(
      `Lichter ${settings.highlight > 0 ? 'hell und hart' : 'weich'} → Lichter ${signed(settings.highlight)}.`,
    );

  settings.dynamicRange = look.p98 < 0.9 || settings.highlight < 0 ? 'dr400' : 'dr200';
  settings.sharpness = look.texture < 0.025 ? -2 : look.texture < 0.04 ? -1 : 0;
  settings.noiseReduction = -4;
  settings.clarity = 0;

  if (look.meanLuma > 0.6) advice.exposureCompensation = '+1/3 bis +2/3';
  else if (look.meanLuma < 0.32) advice.exposureCompensation = '−1/3 bis −2/3';
  if (advice.exposureCompensation)
    reasons.push(
      `Helligkeit im Schnitt ${percent(look.meanLuma)} → Belichtungskorrektur ${advice.exposureCompensation}.`,
    );

  return { settings: normalizeSettings(settings), advice, reasons, name };
}

const FALLBACK_FILM: FilmCharacter = {
  film: 'provia',
  saturation: 0,
  contrast: 0,
  warmth: 0,
  name: 'Natürlich',
};

function closestFilm(saturation: number, contrast: number, warmth: number): FilmCharacter {
  let best = FALLBACK_FILM;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const character of FILM_CHARACTERS) {
    const distance =
      (character.saturation - saturation) ** 2 +
      (character.contrast - contrast) ** 2 +
      0.5 * (character.warmth - clamp(warmth, -1, 1)) ** 2;
    if (distance < bestDistance) {
      best = character;
      bestDistance = distance;
    }
  }
  return best;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampStep(value: number, range: { min: number; max: number }): number {
  return clamp(value, range.min, range.max) || 0;
}

function halfStep(value: number): number {
  return clamp(Math.round(value * 2) / 2, -2, RANGES.tone.max) || 0;
}

function describe(value: number, low: string, high: string): string {
  if (value < -0.5) return `stark ${low}`;
  if (value < -0.15) return low;
  if (value > 0.5) return `sehr ${high}`;
  if (value > 0.15) return high;
  return 'ausgewogen';
}

function effectName(effect: Effect): string {
  return effect === 'strong' ? 'stark' : effect === 'weak' ? 'schwach' : 'aus';
}

function signed(value: number): string {
  const text = Math.abs(value).toString().replace('.', ',');
  return value > 0 ? `+${text}` : value < 0 ? `−${text}` : text;
}

function percent(value: number): string {
  return `${Math.round(value * 100)} %`;
}
