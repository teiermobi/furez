/*
 * Names stand on the photo without a box and without a shadow. So the photo steps back around the one at the mark, softly
 * and just as far as the writing needs. Everywhere else it is what the recipe makes of it, also while the dial turns: the
 * look of a recipe is what the page is about, and a photo that gets darker and brighter again shows none.
 */

/** How clearly a name is seen: at the mark, beside it, one further, and then not at all. */
export const SEEN = [1, 0.5, 0.24];

/** How clearly a name is seen `away` from the mark. A small phone has room for less. */
export function seenAt(away: number, small: boolean): number {
  'worklet';
  const before = Math.floor(away);
  const at = (names: number): number => (small && names > 1 ? 0 : (SEEN[names] ?? 0));
  return at(before) + (at(before + 1) - at(before)) * (away - before);
}

/** What WCAG asks of large text, and of the small line under the name at the mark. */
export const LARGE_TEXT = 3;
export const SMALL_TEXT = 4.5;
/** WCAG reckons with this much light on every screen, because none is quite black. */
const FLARE = 0.05;
/** In linear light, like everything that says how bright something is. */
const GOLD = 0.41;
const CHALK = 0.83;

/** How bright it may be behind writing that is this bright. A little less, because the shader reckons roughly. */
const behind = (writing: number, contrast: number): number => 0.95 * ((writing + FLARE) / contrast - FLARE);
/** On the left, behind the sign of a slot. The small line under the name needs no less. */
export const LEFT = behind(GOLD, LARGE_TEXT);
/** Further right, where only the name is written. */
export const MARK = behind(CHALK, LARGE_TEXT);

/** The share of the pixels behind the names that may be brighter than reckoned with. The shader holds them back. */
const OUTLIERS = 0.1;

function linear(channel: number): number {
  const part = channel / 255;
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
}

const luminance = (red: number, green: number, blue: number): number =>
  0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);

/** The brightness of the photo behind the names: brighter than nine tenths of its pixels (RGBA, 0 to 255). */
export function brightnessOf(pixels: Uint8Array): number {
  const all: number[] = [];
  for (let at = 0; at + 3 < pixels.length; at += 4)
    all.push(luminance(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0));
  all.sort((a, b) => a - b);
  return all[Math.floor((all.length - 1) * (1 - OUTLIERS))] ?? 0;
}

/** How much of the photo's light is left behind the names: all of it when it is dark. The shader takes it off the sRGB values. */
export function lightFor(brightness: number): number {
  return brightness <= LEFT ? 1 : (LEFT / brightness) ** (1 / 2.2);
}

const parts = (colour: string): number[] => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));

/** The accent for letters on the photo: with as much chalk in it as makes it as bright as gold. Gold stays gold. */
export function asLetters(accent: string, chalk: string): string {
  const light = parts(chalk);
  for (let share = 0; share < 1; share += 0.05) {
    const [red = 0, green = 0, blue = 0] = parts(accent).map((part, at) =>
      Math.round(part + ((light[at] ?? part) - part) * share),
    );
    if (luminance(red, green, blue) >= GOLD) return `rgb(${red}, ${green}, ${blue})`;
  }
  return chalk;
}

/** The small line under the name at the mark goes this far, in parts of the page's width. */
const LINE = 0.46;

/**
 * How far to the right there is writing at the mark while the dial stands at `position`. `ends` says it for every name, in
 * parts of the page's width.
 */
export function reachAt(ends: readonly number[], position: number): number {
  'worklet';
  let reach = LINE;
  for (let index = Math.max(0, Math.floor(position)); index <= position + 1; index += 1) {
    const away = Math.abs(index - position);
    // Between two names both are at the mark. A name that comes in from far away takes its place softly.
    reach = Math.max(reach, (ends[index] ?? 0) * Math.min(1, Math.max(0, 2 - 2 * away)));
  }
  return reach;
}
