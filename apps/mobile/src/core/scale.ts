/** A value on a scale of ticks, as the camera draws its exposure. */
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

export function toIndex(range: Range, value: number): number {
  'worklet';
  return Math.min(stepsOf(range), Math.max(0, Math.round((value - range.min) / range.step)));
}

/** One step up or down, within the range. */
export function stepped(range: Range, value: number, by: 1 | -1): number {
  return toValue(range, toIndex(range, value) + by);
}

/** Every tick would be a wall of lines on a fine scale: at most `most`, evenly spread, both ends included. */
export function ticksOf(range: Range, most: number): number[] {
  const steps = stepsOf(range);
  const every = [1, 2, 3, 5, 10, 25, 50, 75, 125, 250].find(
    (size) => steps % size === 0 && steps / size < most,
  );
  const size = every ?? steps;
  return Array.from({ length: steps / size + 1 }, (_, index) => index * size);
}
