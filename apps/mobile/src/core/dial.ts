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

/** A place that lingers on every tick and moves quickly between two of them. */
export function magnetic(position: number): number {
  'worklet';
  const tick = Math.round(position);
  const beside = position - tick;
  return tick + 4 * beside * beside * beside;
}

/** What lies at a position in a row of number lists: one of them, or the mixture of the two around it. */
export function mixedAt(rows: readonly number[][], position: number): number[] {
  'worklet';
  const inside = clampIndex(position, rows.length);
  const from = Math.floor(inside);
  const here = rows[from] ?? [];
  const next = rows[from + 1];
  const part = inside - from;
  if (part === 0 || !next) return here;
  // Rests on each of them and moves quickly in between.
  const amount = part * part * (3 - 2 * part);
  return here.map((value, at) => value + ((next[at] ?? value) - value) * amount);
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
