/**
 * The place on a row of things: `position` is a number, not an index. 1.4 is the second one, almost half on its way to
 * the third. All of this runs on the UI thread as well as in the tests.
 */

export function clampIndex(value: number, count: number): number {
  'worklet';
  return Math.min(Math.max(count - 1, 0), Math.max(0, value));
}

/** A spring without any swing: it arrives, and that is that. */
export const DETENT = { mass: 1, stiffness: 225, damping: 30 } as const;

/** A finger has a direction once it has gone so far (points). */
export const DECIDED = 8;
/** A thumb that goes up draws a curve: a little across still means up or down. */
const CURVE = 1.2;

/** Up or down, and not to the side. A hard flick may have gone far to both before anyone hears of it. */
export function upright(across: number, down: number): boolean {
  'worklet';
  return Math.abs(down) * CURVE >= Math.abs(across);
}

/** A flick is over after this long (ms), and a long one after this. */
const FLICK_MS = 250;
const LONGEST_FLICK_MS = 700;
/** Nobody pulls so far (points) before the first report of it: that was a hard flick. */
const FAR_AT_FIRST = 40;

/**
 * How fast a finger was when it let go. A short hard flick can be over after a single report, and then the system knows
 * no speed: the way and the time (ms) tell it. `first` is how far it had gone when it was heard of; the end of a flick
 * that was heard of late can be late as well.
 */
export function speedAtEnd(way: number, first: number, lasted: number, reported: number): number {
  'worklet';
  const longest = Math.abs(first) > FAR_AT_FIRST ? LONGEST_FLICK_MS : FLICK_MS;
  if (lasted > longest || way * reported < 0) return reported;
  const average = (way / Math.max(Math.min(lasted, FLICK_MS), 1)) * 1000;
  return Math.abs(reported) < Math.abs(average) ? average : reported;
}

/** Closer than this nobody sees a difference: a tenth of one step of 255. */
const SAME = 0.0004;

/**
 * One step of a soft approach: after `passed` ms `shown` has come nearer to `aim`, by two thirds of the way in every
 * `softness` ms. Returns `aim` itself once there is nothing left to see.
 */
export function approach(shown: number[], aim: number[], passed: number, softness: number): number[] {
  'worklet';
  const left = Math.exp(-passed / softness);
  const next = shown.map((value, at) => {
    const to = aim[at] ?? value;
    return to + (value - to) * left;
  });
  return next.every((value, at) => Math.abs((aim[at] ?? value) - value) <= SAME) ? aim : next;
}
