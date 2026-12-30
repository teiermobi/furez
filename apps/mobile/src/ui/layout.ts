import type { Size } from '../look/photos';

/** A phone without room to spare. */
const SMALL = 700;
export const BUTTON = 56;

/** The photo of a recipe goes from edge to edge, up behind the time, and leaves the rest to the two dials. */
export function recipePhotoSize({ width, height }: Size): Size {
  return { width, height: Math.round(height * (height < SMALL ? 0.56 : 0.6)) };
}

/** What a page about something else shows of a photo. */
export function photoStripSize({ width, height }: Size): Size {
  return { width, height: Math.round(Math.min((width * 2) / 3, height * (height < SMALL ? 0.29 : 0.32))) };
}

/** The two dials of a recipe, in points. Heights count from the upper edge of the instrument. */
export interface InstrumentSize {
  height: number;
  /** The middle of the chosen setting, and where it goes to make room for a plane. */
  chosen: number;
  lifted: number;
  /** From one setting to the next, and from there to the one after it. */
  spacing: number;
  beyond: number;
  /** The gap that opens under the chosen setting for its value. */
  band: number;
  /** How clearly the first and the second neighbour are seen. */
  strengths: readonly [number, number];
  /** The letters of the chosen setting; its neighbours are `aside` as large. */
  letters: number;
  aside: number;
  /** How much the letters have grown with the phone's setting. */
  grown: number;
}

/** How far below its top a title ends: there the instrument begins. */
export const TITLE = 48;

/** Where everything stands on the page of a recipe. */
export function recipeLayout(
  window: Size,
  foot: number,
  grown = 1,
): { photo: Size; title: number; top: number; button: number; instrument: InstrumentSize } {
  const small = window.height < SMALL;
  const photo = recipePhotoSize(window);
  const title = photo.height - (small ? 76 : 102);
  const top = title + TITLE;
  const button = window.height - foot - BUTTON;
  return {
    photo,
    title,
    top,
    button,
    instrument: small
      ? {
          height: button - top - 8,
          chosen: 86,
          lifted: 34,
          spacing: 44,
          beyond: 34,
          band: 58,
          strengths: [1, 0],
          letters: 26 * grown,
          aside: 0.73,
          grown,
        }
      : {
          height: button - top - 10,
          chosen: 120,
          lifted: 58,
          spacing: 50,
          beyond: 40,
          band: 64,
          strengths: [1, 0.42],
          letters: 30 * grown,
          aside: 0.7,
          grown,
        },
  };
}

/** A letter of Geist is about this much of its size wide. */
const LETTER = 0.54;
const APART = 14;
/** Two values are written smaller than one, and are never wider than so many letters. */
const TWO = 0.8;
const TWO_LETTERS = 8.5;

/** How large a setting and its value are written, so that both have room on one line: at the mark, and beside it. */
export function lineLetters(
  { letters, aside }: InstrumentSize,
  room: number,
  kind: 'ticks' | 'words' | 'plane',
  label: string,
  value: string,
): { label: number; value: number; beside: number } {
  const wide = letters * LETTER;
  /** Beside the mark both are smaller, so that a long value has more room there. */
  const besides = (named: number): number =>
    Math.min(
      letters,
      ((room / aside - named * LETTER * label.length - APART) / (wide * value.length)) * letters,
    );
  if (kind === 'plane') {
    const size = Math.min(letters, ((room - APART) / (wide * (label.length + TWO * TWO_LETTERS))) * letters);
    return { label: size, value: size * TWO, beside: besides(size) };
  }
  const size = Math.min(letters, (room / (wide * label.length)) * letters);
  return { label: size, value: letters, beside: kind === 'ticks' ? letters : besides(size) };
}

/** The name of a recipe, a little larger than its settings. A long one shrinks, up to where it still is a title. */
export function titleLetters({ letters, grown }: InstrumentSize, room: number, length: number): number {
  const largest = letters * 1.2;
  return Math.max(22 * grown, Math.min(largest, room / (LETTER * length)));
}
