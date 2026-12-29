/*
 * Names stand on the photo without a box or a veil behind them. So the whole photo steps back, just as far as the
 * writing on it needs, and not further: a dark photo keeps its light.
 */

/** The names beside the mark, in linear light: chalk, a little transparent. */
const WRITING = 0.66;
/** What WCAG asks of large text. */
const CONTRAST = 3;
const DARKEST = 0.44;
export const BRIGHTEST = 0.78;
/** The share of the pixels behind the names that may be brighter than reckoned with. */
const OUTLIERS = 0.1;

function linear(channel: number): number {
  const part = channel / 255;
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
}

/** The brightness of the photo behind the names: brighter than nine tenths of its pixels (RGBA, 0 to 255). */
export function brightnessOf(pixels: Uint8Array): number {
  const all: number[] = [];
  for (let at = 0; at + 3 < pixels.length; at += 4)
    all.push(
      0.2126 * linear(pixels[at] ?? 0) +
        0.7152 * linear(pixels[at + 1] ?? 0) +
        0.0722 * linear(pixels[at + 2] ?? 0),
    );
  all.sort((a, b) => a - b);
  return all[Math.floor((all.length - 1) * (1 - OUTLIERS))] ?? 0;
}

/** How much of the photo's light is left so that names on it can be read. The shader takes it off the sRGB values. */
export function lightFor(brightness: number): number {
  const allowed = (WRITING + 0.05) / CONTRAST - 0.05;
  if (brightness <= 0) return BRIGHTEST;
  return Math.min(BRIGHTEST, Math.max(DARKEST, (allowed / brightness) ** (1 / 2.2)));
}
