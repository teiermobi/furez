import type { Control } from '../core/controls';
import type { Size } from '../look/photos';

/** A phone without room to spare. */
const SMALL = 700;
/** From here on letters count as large. */
const LARGE = 1.2;
export const BUTTON = 56;

/** A photo on a page keeps this much room to both sides, as the system's bar does. */
export const CARD_MARGIN = 14;
/** The line with the buttons, and what lies between it and the photo. */
const HEAD_LINE = 44 + 12;
/** Where the photo of a page begins. */
export const photoTop = (head: number): number => head + HEAD_LINE;

/** The photo on the page of a recipe, as tall as it ever gets there. */
export function recipePhotoSize({ width, height }: Size, head: number): Size {
  return {
    width: width - 2 * CARD_MARGIN,
    height: Math.round(height * (height < SMALL ? 0.5 : 0.55)) - photoTop(head),
  };
}

/** What a page about something else shows of a photo. */
export function photoStripSize({ width, height }: Size): Size {
  const wide = width - 2 * CARD_MARGIN;
  return {
    width: wide,
    height: Math.round(Math.min((wide * 2) / 3, height * (height < SMALL ? 0.29 : 0.32))),
  };
}

/** The first page: the head, the photo, the name of its recipe, and the row of all of them. */
export interface HomeLayout {
  photo: Size;
  top: number;
  names: number;
  /** Where the row begins, and how large the small photos in it are. */
  rail: number;
  tile: number;
}

/** The name and the line under it, in letters as they come. */
export const NAMES = 68;

export function homeLayout(
  { width, height }: Size,
  { head, foot, grown }: { head: number; foot: number; grown: number },
): HomeLayout {
  const small = height < SMALL;
  const tile = small ? 56 : 64;
  const rail = height - foot - tile;
  const names = Math.round(rail - (small ? 12 : 16) - NAMES * grown);
  const top = photoTop(head);
  return {
    photo: { width: width - 2 * CARD_MARGIN, height: names - (small ? 14 : 22) - top },
    top,
    names,
    rail,
    tile,
  };
}

/** The name of a recipe, under its photo. */
export const TITLE = 48;
/** The two buttons of a number, and the scale with the numbers under it. */
export const ROUND = 64;
/** A scale, and what lies between the parts of one setting. */
export const scaleSize = (small: boolean): { scale: number; gap: number } =>
  small ? { scale: 62, gap: 8 } : { scale: 74, gap: 18 };

/** Where everything stands while all settings are in sight. */
export interface Overview {
  /** Where the photo ends. */
  photo: number;
  title: number;
  top: number;
  /** The first surface: the film on a line of its own, and under it every word, side by side. */
  pad: number;
  film: number;
  cell: number;
  columns: number;
  gap: number;
  /** The second one: every number on its scale. */
  levels: number;
  /** All of it together. */
  height: number;
  /** The end of what can be seen. When there is more, it scrolls. */
  bottom: number;
}

/** Where everything stands while one of them is set. */
export interface Single {
  /** Where the photo ends. */
  photo: number;
  top: number;
  head: number;
  /** The height of a word, or of the field between the colours. */
  row: number;
  /** Above and below what lies on the surface, and the same for the temperature under the words. */
  air: number;
  under: number;
  height: number;
  bottom: number;
  scrolls: boolean;
}

export interface RecipeLayout {
  small: boolean;
  /** How much the letters have grown with the phone's setting. */
  grown: number;
  still: boolean;
  /** The width of the page. */
  width: number;
  /** Where the photo begins, and how large it is at most. */
  top: number;
  photo: Size;
  button: number;
  overview: Overview;
}

/** So many settings at most are words or a pair of colours. */
const WORDS = 6;

/** With `still` the photo keeps its height when a setting opens, as far as that setting leaves it the room. */
export function recipeLayout(
  window: Size,
  { head, foot }: { head: number; foot: number },
  { grown = 1, still = false }: { grown?: number; still?: boolean } = {},
): RecipeLayout {
  const small = window.height < SMALL;
  const top = photoTop(head);
  const photo = recipePhotoSize(window, head);
  const button = window.height - foot - BUTTON;
  // Large letters need the room of two.
  const columns = grown > LARGE ? 2 : 3;
  const [pad, gap] = small ? [4, 6] : [6, 8];
  const film = Math.round((small ? 41 : 44) * grown + (small ? 7 : 12));
  const cell = Math.round((small ? 39 : 41) * grown + (small ? 7 : 11));
  const levels = Math.round((small ? 106 : 148) + 42 * grown);
  const height = 2 * pad + film + (WORDS / columns) * cell + gap + levels;
  const bottom = button - (small ? 8 : 14);
  // The photo takes what the name and the settings leave, so that nothing has to scroll. It never gets wider than a photo
  // of the camera, and never so low that it says nothing any more.
  const over = small ? 4 : 10;
  const name = over + TITLE + (small ? 4 : 8);
  // The button keeps the same distance on a small phone, where a single setting needs these points for itself.
  const left = bottom - (small ? 5 : 0) - height - name - top;
  const seen = top + Math.round(Math.min((photo.width * 2) / 3, Math.max(window.height * 0.17, left)));
  return {
    small,
    grown,
    still,
    width: window.width,
    top,
    photo,
    button,
    overview: {
      photo: seen,
      title: seen + over,
      top: seen + name,
      pad,
      film,
      cell,
      columns,
      gap,
      levels,
      height,
      bottom,
    },
  };
}

/** Rows of words are never lower than this, and never higher. */
const LOWEST = { small: 34, large: 38 };
const HIGHEST = 46;
/** Above and below what lies on a surface: words, a number alone, and a temperature under the words. */
const AIR = {
  small: { words: 4, number: 8, under: 0 },
  large: { words: 7, number: 16, under: 12 },
};

/** The page of one setting: everything of it is in sight, and the photo takes the rest. */
export function singleLayout(
  { small, grown, still, top, photo, overview }: RecipeLayout,
  control: Control,
): Single {
  const head = Math.round((small ? 44 : 54) * Math.min(1.2, grown));
  const bottom = overview.bottom;
  const least = top + Math.round(photo.height * (small ? 0.26 : 0.3));
  const { scale, gap } = scaleSize(small);
  const number = ROUND + gap + scale;
  const air = AIR[small ? 'small' : 'large'];
  let row = 0;
  let inside: number;
  if (control.kind === 'number') inside = number + 2 * air.number;
  else if (control.kind === 'plane') {
    // As long to the sides as up and down, with room for the names of the colours.
    row = Math.min(photo.width - 56, bottom - head - overview.photo * 0.9);
    inside = row;
  } else {
    const rows = Math.max(...control.columns.map((column) => column.length));
    // The temperature comes and goes with one of the words. Its place is always there, so that nothing else moves.
    const under = 2 * air.words + (control.id === 'whiteBalance' ? overview.gap + number + 2 * air.under : 0);
    const fits = (bottom - head - least - under) / rows;
    row = Math.floor(
      Math.min(HIGHEST, Math.max(small ? LOWEST.small : LOWEST.large, fits)) * Math.max(1, grown * 0.95),
    );
    inside = rows * row + under;
  }
  const height = head + inside;
  const most = still ? overview.photo : top + photo.height;
  const seen = Math.round(Math.min(most, Math.max(least, bottom - height)));
  // What is left over makes room above, where the photo ends.
  const above = Math.min(small ? 10 : 20, Math.max(0, (bottom - seen - height) / 2));
  return {
    photo: seen,
    top: Math.round(seen + above),
    head,
    row,
    height,
    bottom,
    air: control.kind === 'number' ? air.number : air.words,
    under: air.under,
    scrolls: seen + above + height > bottom + 1,
  };
}

/** A letter of Geist is about this much of its size wide. */
const LETTER = 0.56;

/** Letters so large that a line fits in its room, and never smaller than `least`. */
export function fitting(text: string, room: number, largest: number, least: number): number {
  return Math.max(least, Math.min(largest, room / (LETTER * Math.max(1, text.length))));
}
