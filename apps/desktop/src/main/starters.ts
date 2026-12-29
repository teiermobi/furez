import type { NewRecipe } from '@frs/domain';
import { STARTER_RECIPES } from '@frs/application';
import type { Strings } from '../shared/i18n';

/** The recipes a new library and the simulated camera start with, in the words of one language. */
export function startersIn({ starters }: Pick<Strings, 'starters'>): NewRecipe[] {
  return STARTER_RECIPES.map((recipe, index) => {
    const words = starters[index];
    if (!words) return recipe;
    return {
      ...recipe,
      name: words.name,
      notes: words.notes,
      tags: [...words.tags],
      advice: { ...recipe.advice, exposureCompensation: words.exposure },
    };
  });
}
