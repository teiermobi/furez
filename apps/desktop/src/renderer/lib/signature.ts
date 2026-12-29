import type { RecipeSettings } from '@frs/domain';
import { lookTransform, type Rgb } from './preview';

/**
 * A recipe's colour signature: six things every photographer knows, shown as this recipe renders them. Ordered
 * from dark to light, so a black-and-white film reads as its own grey scale and its filter shows in the middle.
 */
export const REFERENCES = [
  { id: 'shadow', label: 'Schatten', rgb: [0.17, 0.17, 0.18] },
  { id: 'red', label: 'Rot', rgb: [0.74, 0.17, 0.15] },
  { id: 'foliage', label: 'Laub', rgb: [0.33, 0.45, 0.18] },
  { id: 'sky', label: 'Himmel', rgb: [0.42, 0.62, 0.86] },
  { id: 'skin', label: 'Haut', rgb: [0.86, 0.65, 0.53] },
  { id: 'light', label: 'Licht', rgb: [0.93, 0.91, 0.86] },
] as const satisfies readonly { id: string; label: string; rgb: Rgb }[];

export type Signature = readonly Rgb[];

const cache = new Map<string, Signature>();
const CACHE_LIMIT = 256;

export function signatureOf(settings: RecipeSettings): Signature {
  const key = JSON.stringify(settings);
  const cached = cache.get(key);
  if (cached) return cached;
  const transform = lookTransform(settings);
  const signature = REFERENCES.map((reference) => transform(reference.rgb));
  cache.set(key, signature);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  return signature;
}

export const css = ([r, g, b]: Rgb): string =>
  `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
