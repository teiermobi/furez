import { grainOf, lookParameters, type RecipeSettings } from '@frs/domain';

/** Numbers per recipe, in the order the shader reads them: seven groups of four. */
export const LOOK_SIZE = 28;

export function lookUniforms(settings: RecipeSettings): number[] {
  const look = lookParameters(settings);
  const grain = grainOf(settings);
  return [
    look.mono ? 1 : 0,
    ...look.monoWeights,
    ...look.whiteBalance,
    look.saturation,
    look.chromeDepth,
    look.blueDepth,
    look.contrast,
    look.highlight,
    look.shadow,
    look.compress,
    grain.amount,
    grain.size,
    ...look.shadowTint,
    0,
    ...look.highlightTint,
    0,
    ...look.tint,
    0,
  ];
}
