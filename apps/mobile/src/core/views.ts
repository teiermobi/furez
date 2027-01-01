import type { ViewId } from './stores';

/*
 * The recipes can be looked at in two ways: one after the other on their photo, or all of them in a list. Both stand on
 * the same recipe.
 */

export const otherView = (view: ViewId): ViewId => (view === 'photo' ? 'list' : 'photo');

/** A list as it is now: `room` is the height in which its rows are seen whole. */
export interface ListPlace {
  count: number;
  row: number;
  room: number;
  offset: number;
}

/** How far down the list has to stand to show a row. It stays where it is when the row is in sight already. */
export function offsetFor(at: number, { count, row, room, offset }: ListPlace): number {
  const furthest = Math.max(0, count * row - room);
  const now = Math.min(furthest, Math.max(0, offset));
  const top = at * row;
  if (at < 0 || (top >= now && top + row <= now + room)) return now;
  // What stands around it is seen as well.
  return Math.min(furthest, Math.max(0, top - Math.max(0, room - row) / 2));
}

/** How far the row of small photos has to stand so that a recipe is in the middle of the screen, or as close as it gets. */
export function railOffset(
  place: number,
  {
    count,
    step,
    tile,
    width,
    margin,
  }: { count: number; step: number; tile: number; width: number; margin: number },
): number {
  'worklet';
  const whole = 2 * margin + count * step - (step - tile);
  return Math.min(Math.max(0, whole - width), Math.max(0, margin + place * step + tile / 2 - width / 2));
}
