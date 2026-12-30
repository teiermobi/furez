/** A value on a scale that shows every stop at once. All of this runs on the UI thread as well as in the tests. */
export interface Range {
  min: number;
  max: number;
  step: number;
}

export function stepsOf({ min, max, step }: Range): number {
  'worklet';
  return Math.round((max - min) / step);
}

export function toValue(range: Range, index: number): number {
  'worklet';
  const inside = Math.min(stepsOf(range), Math.max(0, Math.round(index)));
  // Steps of a half stay exact; anything finer would need rounding.
  return range.min + inside * range.step;
}

/** The value under a finger: `x` points from the first stop, on a scale so wide from the first to the last. */
export function valueUnder(range: Range, x: number, width: number): number {
  'worklet';
  return width > 0 ? toValue(range, (x / width) * stepsOf(range)) : range.min;
}

/** Where a value stands on the scale, from 0 to 1. One from elsewhere may lie between two stops. */
export function shareOf({ min, max }: Range, value: number): number {
  'worklet';
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/** One step on. A value between two stops goes to the next one in that direction. */
export function stepFrom(range: Range, value: number, by: 1 | -1): number {
  const place = (value - range.min) / range.step;
  return toValue(range, by > 0 ? Math.floor(place) + 1 : Math.ceil(place) - 1);
}

/** A mark of the scale: 0 is a short one, 2 the longest. */
export interface Tick {
  value: number;
  length: 0 | 1 | 2;
  /** Has its number under it. */
  named: boolean;
}
