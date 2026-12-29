import { STARTER_RECIPES, type LibraryService } from '@frs/application';
import type { Recipe } from '@frs/domain';
import type { Strings } from '../i18n/strings';

/** The three recipes to start with, named in the person's language. The first is the newest, so it is listed first. */
export function starterRecipes(library: LibraryService, t: Strings): Recipe[] {
  return STARTER_RECIPES.map((starter, index) => {
    const words = t.starters[index];
    const recipe = library.create({
      ...starter,
      name: words?.name ?? starter.name,
      notes: words?.notes ?? '',
      tags: [],
      advice: { iso: t.starterAdvice.iso, exposureCompensation: t.starterAdvice.exposure },
    });
    const at = new Date(new Date(recipe.createdAt).getTime() - index * 1000).toISOString();
    return { ...recipe, createdAt: at, updatedAt: at };
  });
}

/** The newest first. Editing a recipe does not move it: the dial stays as the hand knows it. */
export function inDialOrder(recipes: readonly Recipe[]): Recipe[] {
  return [...recipes].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
