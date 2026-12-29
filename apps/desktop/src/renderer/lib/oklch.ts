import type { Rgb } from '@frs/domain';
import { oklab } from './colour-match';

/*
 * OKLCH: lightness, chroma (how colourful) and hue, in steps that look equal. The colour picker works in it, so a
 * move in its field is a visible change for every colour, dark ones too: in HSV a near-black barely changes
 * whatever the hue, which made tinting the shadows look like it did nothing.
 */

export interface Lch {
  /** 0 (black) to 1 (white). */
  l: number;
  /** 0 (grey) to about 0.37 at the edge of sRGB. */
  c: number;
  /** Degrees, 0 to 360. */
  h: number;
}

const fromLinear = (channel: number): number =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;

/** OKLCH to linear sRGB, unclamped: values outside 0…1 lie outside what a screen can show. */
function linearOf({ l, c, h }: Lch): [number, number, number] {
  const radians = (h * Math.PI) / 180;
  const a = c * Math.cos(radians);
  const b = c * Math.sin(radians);
  const lp = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mp = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const sp = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * lp - 3.3077115913 * mp + 0.2309699292 * sp,
    -1.2684380046 * lp + 2.6097574011 * mp - 0.3413193965 * sp,
    -0.0041960863 * lp - 0.7034186147 * mp + 1.707614701 * sp,
  ];
}

const EDGE = 1e-4;
export const inGamut = (lch: Lch): boolean =>
  linearOf(lch).every((channel) => channel >= -EDGE && channel <= 1 + EDGE);

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** OKLCH to sRGB (0…1), clipped to what a screen shows. */
export function rgbOfLch(lch: Lch): Rgb {
  const [r, g, b] = linearOf(lch);
  return [clamp01(fromLinear(clamp01(r))), clamp01(fromLinear(clamp01(g))), clamp01(fromLinear(clamp01(b)))];
}

/** sRGB to OKLCH; `hue` is kept for greys, which have none of their own. */
export function lchOf(rgb: Rgb, hue = 0): Lch {
  const [l, a, b] = oklab(rgb);
  const c = Math.hypot(a, b);
  let h = hue;
  if (c > 1e-4) {
    h = (Math.atan2(b, a) * 180) / Math.PI;
    if (h < 0) h += 360;
  }
  return { l, c, h };
}

/** The same lightness and hue with as much chroma as the screen can show, at most `lch.c`. */
export function withinGamut(lch: Lch): Lch {
  if (inGamut(lch)) return lch;
  let low = 0;
  let high = lch.c;
  for (let step = 0; step < 18; step++) {
    const middle = (low + high) / 2;
    if (inGamut({ ...lch, c: middle })) low = middle;
    else high = middle;
  }
  return { ...lch, c: low };
}
