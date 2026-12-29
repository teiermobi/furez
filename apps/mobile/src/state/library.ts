import { LibraryService } from '@frs/application';
import { cameraSlotName, type Clock, type IdSource, type Recipe } from '@frs/domain';
import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { getLocales } from 'expo-localization';
import { create } from 'zustand';
import { inDialOrder, starterRecipes } from '../core/starters';
import { DEFAULT_PREFERENCES, FolderRecipeStore, PreferenceStore, type Preferences } from '../core/stores';
import { de } from '../i18n/de';
import { en } from '../i18n/en';
import { languageOf, type Strings } from '../i18n/strings';
import { DeviceFolder } from '../storage/device-folder';

/** A short word at the foot of the screen, with the way back when there is one. */
export interface Notice {
  text: string;
  action?: { label: string; run: () => void };
}

interface AppState {
  ready: boolean;
  t: Strings;
  recipes: Recipe[];
  preferences: Preferences;
  notice: Notice | undefined;
}

export const clock: Clock = { now: () => new Date() };
export const ids: IdSource = { uuid: () => randomUUID() };

const recipeFolder = new DeviceFolder(`${Paths.document.uri}/recipes`);
const photoFolder = new DeviceFolder(`${Paths.document.uri}/photo`);
const preferenceStore = new PreferenceStore(new DeviceFolder(`${Paths.document.uri}/app`));
export const library = new LibraryService({ store: new FolderRecipeStore(recipeFolder), clock, ids });

function strings(): Strings {
  return languageOf(getLocales()[0].languageCode) === 'de' ? de : en;
}

export const useApp = create<AppState>(() => ({
  ready: false,
  t: strings(),
  recipes: [],
  preferences: DEFAULT_PREFERENCES,
  notice: undefined,
}));

const { getState: app, setState: set } = useApp;

export const useStrings = (): Strings => useApp((state) => state.t);

/** The language can be changed in the phone's settings while the app sleeps. */
export function followLanguage(): void {
  const t = strings();
  if (t !== app().t) set({ t });
}

export async function start(): Promise<void> {
  const preferences = await preferenceStore.get();
  if (!preferences.seeded) {
    if ((await library.list()).length === 0) await saveAll(starterRecipes(library, app().t));
    preferences.seeded = true;
    await preferenceStore.set(preferences);
  }
  set({ preferences, recipes: inDialOrder(await library.list()), ready: true });
}

export async function prefer(change: Partial<Preferences>): Promise<void> {
  const preferences = { ...app().preferences, ...change };
  set({ preferences });
  await preferenceStore.set(preferences);
}

export function recipeOf(id: string | undefined): Recipe | undefined {
  return app().recipes.find((recipe) => recipe.id === id);
}

/** Shows an edit at once and keeps it. */
export async function keep(recipe: Recipe): Promise<void> {
  set({ recipes: app().recipes.map((entry) => (entry.id === recipe.id ? recipe : entry)) });
  const saved = await library.update(recipe);
  // Typing may already be further on; only what is still the same takes the tidied version.
  set({
    recipes: app().recipes.map((entry) => (entry === recipe ? { ...saved, name: recipe.name } : entry)),
  });
}

export async function add(recipes: readonly Recipe[]): Promise<void> {
  const now = Date.now();
  // One after another in time, so the first of several is the newest and stands first on the dial.
  const dated = recipes.map((recipe, index): Recipe => {
    const at = new Date(now - index).toISOString();
    return { ...recipe, createdAt: at, updatedAt: at };
  });
  await saveAll(dated);
  set({ recipes: inDialOrder([...app().recipes, ...dated]) });
  await prefer({ lastRecipe: dated[0]?.id ?? null });
}

/** At once and without a question, because there is a way back. */
export async function remove(recipe: Recipe): Promise<void> {
  const { recipes, t } = app();
  const at = recipes.findIndex((entry) => entry.id === recipe.id);
  set({ recipes: recipes.filter((entry) => entry.id !== recipe.id) });
  await library.remove(recipe.id);
  const neighbour = app().recipes[Math.min(at, app().recipes.length - 1)];
  await prefer({ lastRecipe: neighbour?.id ?? null });
  tell(t.home.deleted(recipe.name), {
    label: t.common.undo,
    run: () => {
      void saveAll([recipe]).then(() => {
        set({ recipes: inDialOrder([...app().recipes, recipe]) });
        return prefer({ lastRecipe: recipe.id });
      });
    },
  });
}

/** The slot a recipe lies on, as far as the camera's own names tell. */
export function slotOf(recipe: Recipe, onCamera: Preferences['onCamera']): string | undefined {
  const name = cameraSlotName(recipe.name);
  return name === '' ? undefined : Object.keys(onCamera).find((slot) => onCamera[slot] === name);
}

let noticeEnds: ReturnType<typeof setTimeout> | undefined;
const NOTICE_MS = 5000;

export function tell(text: string, action?: Notice['action']): void {
  clearTimeout(noticeEnds);
  set({ notice: action ? { text, action } : { text } });
  noticeEnds = setTimeout(hush, NOTICE_MS);
}

export function hush(): void {
  clearTimeout(noticeEnds);
  set({ notice: undefined });
}

/** The person's own preview photo: a smaller copy that stays in the app. */
export const ownPhoto = {
  uri: (name: string): string => photoFolder.uri(name),
  keep: async (data: Uint8Array): Promise<void> => {
    const before = app().preferences.ownPhoto;
    const name = `${ids.uuid()}.jpg`;
    await photoFolder.write(name, data);
    await prefer({ photo: 'own', ownPhoto: name });
    if (before) await photoFolder.remove(before);
  },
};

async function saveAll(recipes: readonly Recipe[]): Promise<void> {
  await library.accept({ format: 'fujirecipe', recipes: [...recipes], issues: [] });
}
