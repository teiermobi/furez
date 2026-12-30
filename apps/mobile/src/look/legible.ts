/*
 * Names stand on the photo without a box and without a shadow. So the photo steps back where they stand, softly and just
 * as far as the writing needs, and keeps its light everywhere else: the look of a recipe is what the page is about.
 * While the dial turns that is behind all of the names. At rest only the one at the mark matters.
 */

/** How clearly a name is seen while the dial turns: at the mark, beside it, one further, and then not at all. */
export const SEEN = [1, 0.78, 0.62];
/** The same at rest: the others are there, and leave the photo alone. */
export const SEEN_AT_REST = [1, 0.5, 0.24];

/** How clearly a name is seen `away` from the mark, from rest (0) to turning (1). A small phone has room for less. */
export function seenAt(away: number, turning: number, small: boolean): number {
  'worklet';
  const before = Math.floor(away);
  const at = (names: number): number => {
    if (small && names > 1) return 0;
    const rests = SEEN_AT_REST[names] ?? 0;
    return rests + ((SEEN[names] ?? 0) - rests) * turning;
  };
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
const WHITE = 1;

/** How bright it may be behind writing that is this bright. A little less, because the shader reckons roughly. */
const behind = (writing: number, contrast: number): number => 0.95 * ((writing + FLARE) / contrast - FLARE);
/** On the left, behind the sign of a slot. The names beside the mark and the small line need no less. */
export const LEFT = behind(GOLD, LARGE_TEXT);
/** Further right, where only the name at the mark is written. */
export const MARK = behind(CHALK, LARGE_TEXT);
/** Where no name stands there are still the signs of the phone, in white. */
export const OPEN = behind(WHITE, LARGE_TEXT);

/** A dark photo keeps this much of its light. */
export const BRIGHTEST = 0.92;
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

/** How much of the photo's light is left behind the names. The shader takes it off the sRGB values. */
export function lightFor(brightness: number): number {
  return brightness <= 0 ? BRIGHTEST : Math.min(BRIGHTEST, (LEFT / brightness) ** (1 / 2.2));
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
 * How far to the right there is writing while the dial stands at `position`: at the mark, and beside it. `ends` says it
 * for every name, in parts of the page's width. A page without names has words from one side to the other.
 */
export function reachAt(ends: readonly (readonly number[])[], position: number): number[] {
  'worklet';
  if (ends.length === 0) return [1, 1];
  const reach = [LINE, LINE];
  for (let index = Math.max(0, Math.floor(position) - 2); index <= position + 3; index += 1) {
    const away = Math.abs(index - position);
    const [atMark = 0, beside = 0] = ends[index] ?? [];
    // Between two names both are at the mark. A name that comes in from far away takes its place softly.
    reach[0] = Math.max(reach[0] ?? 0, atMark * Math.min(1, Math.max(0, 2 - 2 * away)));
    reach[1] = Math.max(reach[1] ?? 0, beside * Math.min(1, Math.max(0, 3 - away)));
  }
  return reach;
}
