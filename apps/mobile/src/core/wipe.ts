import { clampIndex } from './dial';

/*
 * The way from one recipe to the next across the photo: the new look comes in with an edge that hangs on the finger. One
 * swipe is one recipe, however hard it was, and nothing goes on by itself. All of this runs on the UI thread as well as
 * in the tests.
 */

/**
 * Which recipe stands at which place of the way. Without a list every recipe stands in its own place. A list is for a tap
 * on one far away: it lies right beside the one that is seen, so that the photo goes there in a single wipe.
 */
export type Way = readonly number[] | null;

export interface Going {
  way: Way;
  /** The place on it: 1.4 is almost half on the way from the second to the third. */
  position: number;
  /** The place it goes to. */
  aim: number;
}

/** What is seen: the recipe left of the edge and the one right of it, and how much of the photo the right one has. */
export interface Passage {
  left: number;
  right: number;
  part: number;
}

const placesOf = (way: Way, count: number): number => {
  'worklet';
  return way === null ? count : way.length;
};

export function passage(position: number, way: Way, count: number): Passage {
  'worklet';
  const places = placesOf(way, count);
  const inside = clampIndex(position, places);
  const left = Math.floor(inside);
  const right = clampIndex(left + 1, places);
  return { left: way?.[left] ?? left, right: way?.[right] ?? right, part: inside - left };
}

/** The recipe at a place: with it the way is over, and every recipe stands in its own place again. */
export function settled(place: number, way: Way): number {
  'worklet';
  return way?.[place] ?? place;
}

/** From what is seen now to one recipe. */
export function wayTo(to: number, position: number, way: Way, count: number): Going {
  'worklet';
  if (way === null && Math.abs(to - position) < 2) return { way, position, aim: to };
  const { left, right, part } = passage(position, way, count);
  if (part === 0)
    return to > left ? { way: [left, to], position: 0, aim: 1 } : { way: [to, left], position: 1, aim: 0 };
  if (to === left) return { way: [left, right], position: part, aim: 0 };
  if (to === right) return { way: [left, right], position: part, aim: 1 };
  const on = to > right || (to > left && part > 0.5);
  return on
    ? { way: [left, right, to], position: part, aim: 2 }
    : { way: [to, left, right], position: part + 1, aim: 0 };
}

/** A finger comes down while the photo is on its way: it finds the neighbours of the recipe it goes to. */
export function roomFor(position: number, aim: number, way: Way, count: number): Going {
  'worklet';
  if (way === null) return { way, position, aim };
  const index = settled(aim, way);
  const before = aim === 0 && index > 0 ? [index - 1] : [];
  const after = aim === way.length - 1 && index < count - 1 ? [index + 1] : [];
  return {
    way: [...before, ...way, ...after],
    position: position + before.length,
    aim: aim + before.length,
  };
}

/** So much of the photo's width is one recipe for a finger: nobody begins right at its edge. */
const REACH = 0.84;
/** Beyond the ends the photo follows a finger only this much. */
const BEYOND = 0.3;
/** Pulled further than this it goes on when the finger lets go. */
const ENOUGH = 0.28;
/** Faster than this (recipes per second) a finger that lets go wants to get on. */
const MOVES = 0.55;
/** Over within this time (ms) it was a flick, however slow. */
const FLICK_MS = 250;
/** Whoever has gone no further than this has changed nothing. */
const NOTHING = 0.03;

/** The way of a finger (points, to the left is on) in recipes. */
export function stepsOf(points: number, width: number): number {
  'worklet';
  return points / (width * REACH);
}

/** Where the photo stands under a finger that came down at `at`, on the way to `from`, and has gone `steps` since. */
export function under(from: number, at: number, steps: number, last: number): number {
  'worklet';
  const position = Math.min(from + 1, Math.max(from - 1, at + steps));
  const inside = Math.min(last, Math.max(0, position));
  return inside + (position - inside) * BEYOND;
}

/** The place a slow finger has chosen so far: when it lets go now, the photo goes there. */
export function leansTo(from: number, steps: number, last: number): number {
  'worklet';
  return Math.abs(steps) > ENOUGH ? Math.min(last, Math.max(0, from + Math.sign(steps))) : from;
}

/** The place where it comes to rest when the finger lets go, after so many steps and ms. */
export function restingPlace(
  from: number,
  { steps, lasted, perSecond }: { steps: number; lasted: number; perSecond: number },
  last: number,
): number {
  'worklet';
  const moves = Math.abs(perSecond) > MOVES;
  // Whoever moves back before letting go wants to stay.
  const back = moves && steps * perSecond < 0;
  if (back) return from;
  const flicks = (moves || lasted <= FLICK_MS) && Math.abs(steps) > NOTHING;
  return leansTo(from, flicks ? Math.sign(steps) : steps, last);
}
