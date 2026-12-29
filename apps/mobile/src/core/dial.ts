/**
 * The film dial: a list of names behind a mark that stays where it is. `position` is a number, not an index: 1.4 is
 * the second name, almost half on its way to the third. All of this runs on the UI thread as well as in the tests.
 */

/** Seconds a flick keeps turning at the speed it was let go with. */
const GLIDE = 0.16;
/** One flick turns at most this many names, so nobody loses their place. */
const LONGEST_FLICK = 8;
/** What is left of a pull beyond either end. */
const RESISTANCE = 0.3;
const FURTHEST_PULL = 0.45;

export function clampIndex(value: number, count: number): number {
  'worklet';
  return Math.min(Math.max(count - 1, 0), Math.max(0, value));
}

/** The position under the finger; beyond the ends the dial gives a little and no more. */
export function pulled(position: number, count: number): number {
  'worklet';
  const inside = clampIndex(position, count);
  const beyond = position - inside;
  const give = Math.min(Math.abs(beyond) * RESISTANCE, FURTHEST_PULL);
  return inside + Math.sign(beyond) * give;
}

/** The name the dial comes to rest on after being let go. `velocity` is in names per second. */
export function restingIndex(position: number, velocity: number, count: number): number {
  'worklet';
  const here = clampIndex(Math.round(position), count);
  const wanted = Math.round(position + velocity * GLIDE);
  const step = Math.min(LONGEST_FLICK, Math.max(-LONGEST_FLICK, wanted - here));
  return clampIndex(here + step, count);
}

/** How long the dial takes for a way of so many names, in milliseconds. */
export function turningTime(names: number): number {
  'worklet';
  return Math.min(720, 260 + Math.abs(names) * 70);
}

/** The two looks around a position and how much of the second shows. */
export function blendAt(position: number, count: number): { from: number; to: number; amount: number } {
  'worklet';
  const inside = clampIndex(position, count);
  const from = Math.floor(inside);
  const to = Math.min(from + 1, Math.max(count - 1, 0));
  const part = inside - from;
  // Rests on each look and moves quickly between them.
  return { from, to, amount: part * part * (3 - 2 * part) };
}

/** How a name looks at a distance from the mark (in names): full at the mark, smaller and fainter away from it. */
export function nameAt(distance: number, small: number): { scale: number; opacity: number } {
  'worklet';
  const away = Math.abs(distance);
  const near = Math.min(away, 1);
  const scale = 1 - (1 - small) * near;
  const opacity = away <= 1 ? 1 - 0.24 * near : Math.max(0, 0.76 - (away - 1) * 0.27);
  return { scale, opacity };
}

/** The distance in points: the name at the mark has more room around it than the others. */
export function offsetAt(distance: number, spacing: number, room: number): number {
  'worklet';
  return distance * spacing + Math.max(-1, Math.min(1, distance)) * room;
}
