import type { Control } from '../core/controls';
import type { Size } from '../look/photos';

/** A phone without room to spare. */
const SMALL = 700;
export const BUTTON = 56;

/** As tall as the photo of a recipe ever gets. It goes up behind the time, and out in the black of the page. */
export function recipePhotoSize({ width, height }: Size): Size {
  return { width, height: Math.round(height * (height < SMALL ? 0.5 : 0.55)) };
}

/** A photo on a page keeps this much room to both sides, as the system's bar does. */
export const CARD_MARGIN = 14;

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
/** The line with the buttons, and what lies between it and the photo. */
const HEAD_LINE = 44 + 12;

export function homeLayout(
  { width, height }: Size,
  { head, foot, grown }: { head: number; foot: number; grown: number },
): HomeLayout {
  const small = height < SMALL;
  const tile = small ? 56 : 64;
  const rail = height - foot - tile;
  const names = Math.round(rail - (small ? 12 : 16) - NAMES * grown);
  const top = head + HEAD_LINE;
  return {
    photo: { width: width - 2 * CARD_MARGIN, height: names - (small ? 14 : 22) - top },
    top,
    names,
    rail,
    tile,
  };
}

/** The name of a recipe, written on the lower end of its photo. */
export const TITLE = 48;
/** The two buttons of a number, and the scale with the numbers under it. */
export const ROUND = 64;
/** A scale, and what lies between the parts of one setting. */
export const scaleSize = (small: boolean): { scale: number; gap: number } =>
  small ? { scale: 62, gap: 8 } : { scale: 74, gap: 18 };

/** Where everything stands while all settings are in sight. */
export interface Overview {
  /** So much of the photo is seen. */
  photo: number;
  title: number;
  top: number;
  /** The film simulation has a line of its own, the others stand in pairs. */
  film: number;
  row: number;
  /** The end of what can be seen. When there is more, it scrolls. */
  bottom: number;
}

/** Where everything stands while one of them is set. */
export interface Single {
  photo: number;
  top: number;
  head: number;
  /** The height of a word, or of the field between the colours. */
  row: number;
  height: number;
  bottom: number;
  scrolls: boolean;
}

export interface RecipeLayout {
  small: boolean;
  /** How much the letters have grown with the phone's setting. */
  grown: number;
  still: boolean;
  photo: Size;
  button: number;
  overview: Overview;
}

const PAIRS = 6;

/** With `still` the photo keeps its height when a setting opens, as far as that setting leaves it the room. */
export function recipeLayout(
  window: Size,
  foot: number,
  { grown = 1, still = false }: { grown?: number; still?: boolean } = {},
): RecipeLayout {
  const small = window.height < SMALL;
  const photo = recipePhotoSize(window);
  const button = window.height - foot - BUTTON;
  const film = Math.round((small ? 34 : 42) * grown + (small ? 12 : 16));
  const row = Math.round((small ? 39 : 42) * grown + (small ? 7 : 14));
  const bottom = button - (small ? 6 : 14);
  // The photo takes what the settings leave, so that nothing has to scroll. It never gets smaller than a photo.
  const left = bottom - film - PAIRS * row;
  const seen = Math.round(Math.min(window.height * 0.39, Math.max(window.height * 0.3, left)));
  return {
    small,
    grown,
    still,
    photo,
    button,
    overview: { photo: seen, title: seen - TITLE - 6, top: seen, film, row, bottom },
  };
}

/** Rows of words are never lower than this, and never higher. */
const LOWEST = { small: 34, large: 40 };
/** The last word does not stand on the button. */
const UNDER = { small: 4, large: 14 };
const HIGHEST = 46;

/** The page of one setting: everything of it is in sight, and the photo takes the rest. */
export function singleLayout(
  { small, grown, still, photo, overview }: RecipeLayout,
  control: Control,
): Single {
  const head = Math.round((small ? 44 : 54) * Math.min(1.2, grown));
  const bottom = overview.bottom;
  const least = Math.round(photo.height * (small ? 0.44 : 0.48));
  const { scale, gap } = scaleSize(small);
  const number = ROUND + gap + scale;
  let row = 0;
  let inside: number;
  if (control.kind === 'number') inside = number;
  else if (control.kind === 'plane') {
    // As long to the sides as up and down, with room for the names of the colours.
    row = Math.min(photo.width - 56, bottom - head - overview.photo * 0.9);
    inside = row;
  } else {
    const rows = Math.max(...control.columns.map((column) => column.length));
    // The temperature comes and goes with one of the words. Its place is always there, so that nothing else moves.
    const under = (control.id === 'whiteBalance' ? gap + number : 0) + (small ? UNDER.small : UNDER.large);
    const fits = (bottom - head - least - under) / rows;
    row = Math.floor(
      Math.min(HIGHEST, Math.max(small ? LOWEST.small : LOWEST.large, fits)) * Math.max(1, grown * 0.95),
    );
    inside = rows * row + under;
  }
  const height = head + inside;
  const most = still ? overview.photo : photo.height;
  const seen = Math.round(Math.min(most, Math.max(least, bottom - height)));
  // What is left over makes room above, where the photo ends.
  const air = Math.min(small ? 10 : 24, Math.max(0, (bottom - seen - height) / 2));
  return {
    photo: seen,
    top: Math.round(seen + air),
    head,
    row,
    height,
    bottom,
    scrolls: seen + air + height > bottom + 1,
  };
}

/** A letter of Geist is about this much of its size wide. */
const LETTER = 0.56;

/** Letters so large that a line fits in its room, and never smaller than `least`. */
export function fitting(text: string, room: number, largest: number, least: number): number {
  return Math.max(least, Math.min(largest, room / (LETTER * Math.max(1, text.length))));
}
