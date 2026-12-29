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
