import { z } from 'zod';
import { normalizeSettings, type NewRecipe } from '../recipe/recipe';
import { recipeSettingsSchema, type Recipe } from '../recipe/schema';
import { err, ok, type Result } from '../result';

/**
 * The recipe collection of FUREZ: `recipes/collection.json` in the public repository. The apps carry a copy and look
 * for a newer one. Whatever they find there, a file or a recipe they cannot read is left out, never shown half.
 */
export const COLLECTION_FORMAT = 'furez-collection';
export const COLLECTION_VERSION = 1;

/** The photos a recipe can be looked at on. */
export const COLLECTION_SCENES = ['street', 'portrait', 'landscape', 'evening', 'night', 'interior'] as const;
export type CollectionScene = (typeof COLLECTION_SCENES)[number];
const isScene = (id: string): id is CollectionScene => COLLECTION_SCENES.some((scene) => scene === id);

export type CollectionLanguage = 'de' | 'en';

const words = (longest: number) => {
  const text = z.string().trim().min(1).max(longest);
  return z.object({ de: text, en: text });
};
const idSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const groupSchema = z.object({ id: idSchema, order: z.number().int(), name: words(40) });
export type CollectionGroup = z.infer<typeof groupSchema>;

const entrySchema = z.object({
  /** Stays for good: by it an app knows a recipe again that someone has taken or seen. */
  id: idSchema,
  group: idSchema,
  added: z.iso.date(),
  name: words(40),
  /** What it is for, in a few words. */
  purpose: words(60),
  /** The one that suits it best comes first. */
  scenes: z.array(z.string()).transform((ids) => ids.filter(isScene)),
  settings: recipeSettingsSchema.transform(normalizeSettings),
  advice: z.object({
    /** The dynamic range needs at least this. */
    minIso: z.number().int().min(64).max(51200).optional(),
    exposureCompensation: z
      .string()
      .max(20)
      .regex(/^[−+0-9/ …]+$/)
      .optional(),
  }),
});
export type CollectionEntry = z.infer<typeof entrySchema>;

const fileSchema = z.object({
  format: z.literal(COLLECTION_FORMAT),
  schemaVersion: z.literal(COLLECTION_VERSION),
  /** The day of the last change: of two files the later one counts. */
  updated: z.iso.date(),
  groups: z.array(z.unknown()),
  recipes: z.array(z.unknown()),
});

export interface Collection {
  updated: string;
  groups: CollectionGroup[];
  recipes: CollectionEntry[];
}

export type CollectionProblem = 'unreadable' | 'newer';

/** Reads the text of the file; `takeCollection` tells the rest. */
export function readCollection(text: string): Result<Collection, CollectionProblem> {
  try {
    return takeCollection(JSON.parse(text));
  } catch {
    return err('unreadable');
  }
}

/** Takes the file as the apps do: single entries that do not hold up are left out, unknown fields ignored. */
export function takeCollection(raw: unknown): Result<Collection, CollectionProblem> {
  const file = fileSchema.safeParse(raw);
  if (!file.success) return err(isNewer(raw) ? 'newer' : 'unreadable');
  const recipes = valid(entrySchema, file.data.recipes);
  if (recipes.length === 0) return err('unreadable');
  return ok({ updated: file.data.updated, groups: valid(groupSchema, file.data.groups), recipes });
}

function isNewer(raw: unknown): boolean {
  const file = z.object({ format: z.literal(COLLECTION_FORMAT), schemaVersion: z.number() }).safeParse(raw);
  return file.success && file.data.schemaVersion > COLLECTION_VERSION;
}

/** What holds up, each id once. */
function valid<T extends { id: string }>(schema: z.ZodType<T>, candidates: readonly unknown[]): T[] {
  const kept = new Map<string, T>();
  for (const candidate of candidates) {
    const parsed = schema.safeParse(candidate);
    if (parsed.success && !kept.has(parsed.data.id)) kept.set(parsed.data.id, parsed.data);
  }
  return [...kept.values()];
}

export interface CollectionSection {
  id: string;
  /** Missing for recipes of a group this app does not know. */
  name?: CollectionGroup['name'];
  recipes: CollectionEntry[];
}

/** The recipes under the headings of their groups; those of an unknown group come last, without one. */
export function collectionSections({ groups, recipes }: Collection): CollectionSection[] {
  const known = [...groups].sort((a, b) => a.order - b.order);
  const sections: CollectionSection[] = known.map(({ id, name }) => ({
    id,
    name,
    recipes: recipes.filter(({ group }) => group === id),
  }));
  const ids = new Set(groups.map(({ id }) => id));
  sections.push({ id: '', recipes: recipes.filter(({ group }) => !ids.has(group)) });
  return sections.filter((section) => section.recipes.length > 0);
}

const ISO_FROM: Readonly<Record<CollectionLanguage, (iso: number) => string>> = {
  de: (iso) => `ab ${iso}`,
  en: (iso) => `${iso} or more`,
};

/** The shooting advice in words, as an own recipe keeps it. */
export function collectionAdvice(
  { advice: { minIso, exposureCompensation } }: CollectionEntry,
  language: CollectionLanguage,
): Recipe['advice'] {
  return {
    ...(minIso === undefined ? {} : { iso: ISO_FROM[language](minIso) }),
    ...(exposureCompensation === undefined ? {} : { exposureCompensation }),
  };
}

/** An own recipe made from one of the collection. From then on the two have nothing to do with each other. */
export function recipeFromCollection(entry: CollectionEntry, language: CollectionLanguage): NewRecipe {
  return {
    name: entry.name[language],
    notes: entry.purpose[language],
    settings: structuredClone(entry.settings),
    advice: collectionAdvice(entry, language),
    source: { kind: 'collection', detail: entry.id },
  };
}

/** Which own recipe was made from which of the collection: its id → the own one, the first that was made. */
export function takenFromCollection(own: readonly Recipe[]): Map<string, Recipe> {
  const taken = new Map<string, Recipe>();
  for (const recipe of [...own].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const { kind, detail } = recipe.source;
    if (kind === 'collection' && detail !== undefined && !taken.has(detail)) taken.set(detail, recipe);
  }
  return taken;
}
