import {
  createRecipe,
  formatRecipeText,
  FUJIRECIPE_EXTENSION,
  fromFujirecipe,
  fromOfrDocument,
  normalizeSettings,
  OFR_EXTENSION,
  parseRecipeText,
  recipeFromExif,
  recipeSchema,
  toFujirecipe,
  toOfrDocument,
  type Clock,
  type ExifTags,
  type IdSource,
  type Issue,
  type LookSuggestion,
  type NewRecipe,
  type Recipe,
  type RecipeSettings,
  type RecipeSource,
} from '@frs/domain';
import type { RecipeStore } from './ports';
import { STARTER_RECIPES } from './seed';

export type ImportFormat = 'fujirecipe' | 'ofr' | 'text' | 'exif';
export type ExportFormat = 'fujirecipe' | 'ofr' | 'text';

/** What an import would add: shown first, saved only after the person confirms. */
export interface ImportPreview {
  format: ImportFormat;
  recipes: Recipe[];
  issues: Issue[];
  /** Set when nothing could be read at all. */
  error?: string;
}

export interface ExportFile {
  fileName: string;
  content: string;
}

export interface LibraryDeps {
  store: RecipeStore;
  clock: Clock;
  ids: IdSource;
  /** Names a recipe that has no name of its own. */
  untitled?: () => string;
}

const NAME_FALLBACK = 'Neues Rezept';

/** The recipe library: create, edit, import, export. Recipes are validated against the schema on every save. */
export class LibraryService {
  constructor(private readonly deps: LibraryDeps) {}

  /** Favourites first, then most recently changed. */
  async list(): Promise<Recipe[]> {
    const recipes = await this.deps.store.list();
    return recipes.sort(
      (a, b) =>
        Number(b.favorite) - Number(a.favorite) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.name.localeCompare(b.name),
    );
  }

  /** Fills an empty library with the starter recipes, once. The newest is listed first, so the first is saved last. */
  async seedIfEmpty(starters: readonly NewRecipe[] = STARTER_RECIPES): Promise<boolean> {
    if ((await this.deps.store.list()).length > 0) return false;
    for (const starter of [...starters].reverse()) await this.deps.store.save(this.create(starter));
    return true;
  }

  create(input: NewRecipe): Recipe {
    return createRecipe(
      { ...input, name: input.name.trim() || this.untitled() },
      this.deps.clock,
      this.deps.ids,
    );
  }

  async add(input: NewRecipe): Promise<Recipe> {
    const recipe = this.create(input);
    await this.deps.store.save(recipe);
    return recipe;
  }

  /** Saves an edited recipe. Throws with the schema's message when it is not valid. */
  async update(recipe: Recipe): Promise<Recipe> {
    const next: Recipe = {
      ...recipe,
      name: recipe.name.trim() || this.untitled(),
      settings: normalizeSettings(recipe.settings),
      updatedAt: this.deps.clock.now().toISOString(),
    };
    const parsed = recipeSchema.safeParse(next);
    if (!parsed.success)
      throw new Error(
        parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
      );
    await this.deps.store.save(parsed.data);
    return parsed.data;
  }

  async duplicate(
    id: string,
    nameOf = (name: string): string => `${name} (Kopie)`,
  ): Promise<Recipe | undefined> {
    const original = await this.deps.store.get(id);
    if (!original) return undefined;
    return this.add({
      name: nameOf(original.name),
      settings: original.settings,
      notes: original.notes,
      tags: original.tags,
      advice: original.advice,
      source: original.source,
    });
  }

  async remove(id: string): Promise<void> {
    await this.deps.store.remove(id);
  }

  /** Reads a dropped or pasted file: .fujirecipe, Open Fuji Recipe JSON (one or a list), or recipe text. */
  async previewImport(fileName: string, content: string): Promise<ImportPreview> {
    const trimmed = content.trim();
    let json: unknown;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        json = JSON.parse(trimmed);
      } catch {
        json = undefined;
      }
    }
    if (isRecord(json) && 'format' in json) return this.previewFujirecipe(trimmed);
    if (isRecord(json) || Array.isArray(json)) return this.previewOfr(json, fileName);
    return this.previewText(trimmed, fileName);
  }

  /** Tags from exiftool → the recipe a Fujifilm photo was taken with. */
  previewExif(fileName: string, tags: ExifTags): ImportPreview {
    const read = recipeFromExif(tags);
    if (!read) {
      return {
        format: 'exif',
        recipes: [],
        issues: [],
        error: 'Dieses Bild enthält kein Fujifilm-Rezept (anderer Hersteller oder bearbeitet).',
      };
    }
    const name = baseName(fileName);
    const recipe = this.create({
      name,
      settings: read.settings,
      advice: read.advice,
      notes: [read.camera && `Aufgenommen mit ${read.camera}`, read.takenAt && `am ${read.takenAt}`]
        .filter(Boolean)
        .join(' '),
      source: { kind: 'exif', detail: fileName },
    });
    return { format: 'exif', recipes: [recipe], issues: read.issues };
  }

  async accept(preview: ImportPreview): Promise<Recipe[]> {
    for (const recipe of preview.recipes) await this.deps.store.save(recipe);
    return preview.recipes;
  }

  async exportRecipes(recipes: readonly Recipe[], format: ExportFormat): Promise<ExportFile[]> {
    switch (format) {
      case 'fujirecipe': {
        const name = recipes.length === 1 && recipes[0] ? fileSlug(recipes[0].name) : 'rezepte';
        return [
          {
            fileName: `${name}${FUJIRECIPE_EXTENSION}`,
            content: toFujirecipe(recipes, this.deps.clock.now()),
          },
        ];
      }
      case 'ofr':
        return Promise.all(
          recipes.map(async (recipe) => ({
            fileName: `${fileSlug(recipe.name)}${OFR_EXTENSION}`,
            content: `${JSON.stringify(
              await toOfrDocument(recipe.settings, {
                name: recipe.name,
                ...(recipe.source.url ? { sourceUrl: recipe.source.url } : {}),
                ...(recipe.source.attribution ? { sourceAttribution: recipe.source.attribution } : {}),
              }),
              null,
              2,
            )}\n`,
          })),
        );
      case 'text':
        return recipes.map((recipe) => ({
          fileName: `${fileSlug(recipe.name)}.txt`,
          content: formatRecipeText(recipe.name, recipe.settings, recipe.advice),
        }));
    }
  }

  /** A recipe from what a camera slot holds. */
  fromCamera(name: string, settings: RecipeSettings, slot: string): Recipe {
    return this.create({ name: name || `Von ${slot}`, settings, source: { kind: 'camera', detail: slot } });
  }

  /** A recipe from reference photos (local analysis or Claude). */
  fromLook(suggestion: LookSuggestion, source: RecipeSource, notes = ''): Recipe {
    return this.create({
      name: suggestion.name,
      settings: suggestion.settings,
      advice: suggestion.advice,
      notes: notes || suggestion.reasons.join('\n'),
      source,
    });
  }

  private untitled(): string {
    return this.deps.untitled?.() ?? NAME_FALLBACK;
  }

  private previewFujirecipe(content: string): ImportPreview {
    const parsed = fromFujirecipe(content);
    if ('error' in parsed) return { format: 'fujirecipe', recipes: [], issues: [], error: parsed.error };
    const recipes = parsed.recipes.map((exported) => ({
      ...exported,
      id: this.deps.ids.uuid(),
      photos: [],
      // One from the collection stays recognisable, whichever way it came.
      source:
        exported.source.kind === 'collection'
          ? exported.source
          : { ...exported.source, kind: 'fujirecipe' as const },
    }));
    return { format: 'fujirecipe', recipes, issues: parsed.issues };
  }

  private async previewOfr(json: unknown, fileName: string): Promise<ImportPreview> {
    const documents = Array.isArray(json) ? json : [json];
    const recipes: Recipe[] = [];
    const issues: Issue[] = [];
    for (const [index, document] of documents.entries()) {
      const parsed = await fromOfrDocument(document);
      if ('error' in parsed) {
        issues.push({
          where: documents.length > 1 ? `Rezept ${index + 1}` : fileName,
          message: parsed.error,
        });
        continue;
      }
      issues.push(...parsed.issues);
      const source: RecipeSource = { kind: 'ofr', detail: fileName };
      if (parsed.envelope.sourceUrl) source.url = parsed.envelope.sourceUrl;
      if (parsed.envelope.sourceAttribution) source.attribution = parsed.envelope.sourceAttribution;
      recipes.push(
        this.create({ name: parsed.envelope.name ?? baseName(fileName), settings: parsed.settings, source }),
      );
    }
    const error = recipes.length === 0 ? (issues[0]?.message ?? 'Keine Rezepte gefunden.') : undefined;
    return error === undefined
      ? { format: 'ofr', recipes, issues }
      : { format: 'ofr', recipes, issues, error };
  }

  private previewText(content: string, fileName: string): ImportPreview {
    const parsed = parseRecipeText(content);
    if (parsed.found.length === 0) {
      return {
        format: 'text',
        recipes: [],
        issues: parsed.issues,
        error: 'Im Text wurden keine Rezept-Einstellungen gefunden.',
      };
    }
    const recipe = this.create({
      name: parsed.name ?? baseName(fileName),
      settings: parsed.settings,
      advice: parsed.advice,
      source: { kind: 'text', detail: fileName },
    });
    return { format: 'text', recipes: [recipe], issues: parsed.issues };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function baseName(fileName: string): string {
  const name = fileName
    .replace(/^.*[\\/]/, '')
    .replace(/\.(ofr\.json|fujirecipe|json|txt|jpe?g|raf|heic)$/i, '');
  return name.trim();
}

/** A file name without characters Finder or other systems object to. */
export function fileSlug(name: string): string {
  const slug = name
    .normalize('NFKC')
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return slug || 'rezept';
}
