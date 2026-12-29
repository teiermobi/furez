import type { Size } from '../look/photos';

/** A phone without room to spare. */
const SMALL = 700;

/** The photo of a recipe goes from edge to edge, and leaves two thirds of the screen to the values. */
export function recipePhotoSize({ width, height }: Size): Size {
  return { width, height: Math.round(Math.min((width * 2) / 3, height * (height < SMALL ? 0.29 : 0.32))) };
}
