import { lookTransform, type RecipeSettings, type Rgb } from '@frs/domain';

/**
 * Six things everybody knows, from dark to light, as the Mac app has them: a shadow, something red, leaves, the sky, skin
 * and light. What a recipe makes of them tells it from every other one.
 */
const KNOWN: readonly Rgb[] = [
  [0.17, 0.17, 0.18],
  [0.74, 0.17, 0.15],
  [0.33, 0.45, 0.18],
  [0.42, 0.62, 0.86],
  [0.86, 0.65, 0.53],
  [0.93, 0.91, 0.86],
];

export function signatureOf(settings: RecipeSettings): string[] {
  const look = lookTransform(settings);
  return KNOWN.map(
    (colour) =>
      `rgb(${look(colour)
        .map((part) => Math.round(part * 255))
        .join(', ')})`,
  );
}
