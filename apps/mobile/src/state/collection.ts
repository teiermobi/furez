import bundled from '@frs/collection';
import { CollectionService, simulatedRepository, type CollectionState } from '@frs/application';
import { recipeFromCollection, takenFromCollection, type CollectionEntry, type Recipe } from '@frs/domain';
import { fetch } from 'expo/fetch';
import { Paths } from 'expo-file-system';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { FolderCollection } from '../core/stores';
import { languageOf, type Language } from '../i18n/strings';
import { DeviceFolder } from '../storage/device-folder';
import { add, clock, library, useApp } from './library';

const service = new CollectionService({
  bundled,
  store: new FolderCollection(new DeviceFolder(`${Paths.document.uri}/app`)),
  // Not the switch for the simulated camera: that one is on real phones as well.
  open: process.env.EXPO_PUBLIC_SIMULATED_COLLECTION === '1' ? simulatedRepository(bundled) : fetch,
  clock,
});

/** The recipes of FUREZ, and which of them have come since the person last looked. */
export const useCollection = create<CollectionState>(() => ({ sections: [], fresh: [] }));

async function show(): Promise<void> {
  useCollection.setState(await service.view());
}

/** What the phone has at once, and then what is new, if a day has gone by. */
export async function lookForNews(): Promise<void> {
  await show();
  if (await service.refresh()) await show();
}

/** Whoever leaves the collection has seen what is new in it. */
export function useSeen(): void {
  useEffect(
    () => () => {
      const { fresh } = useCollection.getState();
      if (fresh.length > 0) void service.see(fresh).then(show);
    },
    [],
  );
}

export const useLanguage = (): Language => languageOf(useApp((state) => state.t.locale));

export function useCollected(id: string | undefined): CollectionEntry | undefined {
  return useCollection((state) => {
    for (const { recipes } of state.sections) {
      const found = recipes.find((recipe) => recipe.id === id);
      if (found) return found;
    }
    return undefined;
  });
}

/** The own recipes that were made from one of the collection, by its id. */
export function useTaken(): ReadonlyMap<string, Recipe> {
  const recipes = useApp((state) => state.recipes);
  return useMemo(() => takenFromCollection(recipes), [recipes]);
}

/** Makes it one of the own recipes. */
export async function take(entry: CollectionEntry, language: Language): Promise<void> {
  await add([library.create(recipeFromCollection(entry, language))]);
}
