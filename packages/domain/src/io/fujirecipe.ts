import { z } from 'zod';
import { recipeSchema, type Recipe } from '../recipe/schema';
import type { Issue } from '../result';

/**
 * The app's own exchange format: `.fujirecipe`, JSON with one or more complete recipes. Sample photos stay local
 * (they are files next to the library), so they are not part of an export.
 */
export const FUJIRECIPE_EXTENSION = '.fujirecipe';
export const FUJIRECIPE_FORMAT = 'fuji-recipe-studio';
export const FUJIRECIPE_VERSION = 1;

const exportedRecipeSchema = recipeSchema.omit({ photos: true });
export type ExportedRecipe = z.infer<typeof exportedRecipeSchema>;

const envelopeSchema = z.object({
  format: z.literal(FUJIRECIPE_FORMAT),
  version: z.literal(FUJIRECIPE_VERSION),
  exportedAt: z.iso.datetime(),
  recipes: z.array(z.unknown()),
});

export function toFujirecipe(recipes: readonly Recipe[], exportedAt: Date): string {
  const document = {
    format: FUJIRECIPE_FORMAT,
    version: FUJIRECIPE_VERSION,
    exportedAt: exportedAt.toISOString(),
    recipes: recipes.map(withoutPhotos),
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

export interface ParsedFujirecipe {
  recipes: ExportedRecipe[];
  issues: Issue[];
}

/** Every valid recipe of the file; each invalid one becomes an issue naming what is wrong. */
export function fromFujirecipe(json: string): ParsedFujirecipe | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { error: 'Die Datei ist kein gültiges JSON.' };
  }
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success)
    return { error: 'Keine .fujirecipe-Datei dieser App (Format oder Version unbekannt).' };

  const recipes: ExportedRecipe[] = [];
  const issues: Issue[] = [];
  envelope.data.recipes.forEach((candidate, index) => {
    const parsed = exportedRecipeSchema.safeParse(candidate);
    if (parsed.success) {
      recipes.push(parsed.data);
      return;
    }
    const name = (candidate as { name?: unknown } | null)?.name;
    for (const issue of parsed.error.issues) {
      issues.push({
        where: `Rezept ${index + 1}${typeof name === 'string' ? ` „${name}“` : ''}: ${issue.path.join('.')}`,
        message: issue.message,
      });
    }
  });
  return { recipes, issues };
}

/** Sample photos are local file references: they stay on this Mac. */
function withoutPhotos(recipe: Recipe): Omit<Recipe, 'photos'> {
  const copy: Partial<Recipe> = { ...recipe };
  delete copy.photos;
  return copy as Omit<Recipe, 'photos'>;
}
