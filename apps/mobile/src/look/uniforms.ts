import { DEFAULT_SETTINGS, grainOf, lookParameters, type RecipeSettings } from '@frs/domain';

/** How bright a colour is, for the recipes that keep it: so a black and white one has something to come from. */
const DAYLIGHT = [0.2126, 0.7152, 0.0722] as const;

/** Numbers per recipe, in the order the shader reads them: seven groups of four. */
export const LOOK_SIZE = 28;

/** Further right than any photo goes: then all of it shows one look. */
export const NO_EDGE = 100_000;

/**
 * What the shader reads behind a look for a single photo that stands still: no other look, no edge, no turn, nothing of
 * it plain. One number too many or too few, and it draws nothing at all.
 */
export const STILL: readonly number[] = [...Array<number>(LOOK_SIZE).fill(0), NO_EDGE, 0, 0, 0];

export function lookUniforms(settings: RecipeSettings): number[] {
  const look = lookParameters(settings);
  const grain = grainOf(settings);
  return [
    look.mono ? 1 : 0,
    ...(look.mono ? look.monoWeights : DAYLIGHT),
    ...look.whiteBalance,
    look.saturation,
    look.chromeDepth,
    look.blueDepth,
    look.contrast,
    look.highlight,
    look.shadow,
    look.compress,
    grain.size === 1 ? grain.amount : 0,
    grain.size === 1 ? 0 : grain.amount,
    ...look.shadowTint,
    0,
    ...look.highlightTint,
    0,
    ...look.tint,
    0,
  ];
}

/**
 * One look for each recipe. Without any the photo is still a photo, as the camera makes it by itself: the row is never
 * empty, because the shader stops the whole app when it gets fewer numbers than it reads.
 */
export const rowsOf = (settings: readonly RecipeSettings[]): number[][] =>
  (settings.length > 0 ? settings : [DEFAULT_SETTINGS]).map(lookUniforms);
