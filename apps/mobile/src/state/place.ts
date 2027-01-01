import { create } from 'zustand';

/** The four places of the bar. Pages on top of them belong to the one below. */
export type Place = 'recipes' | 'photos' | 'camera' | 'settings';

const PATHS: Readonly<Record<string, Place>> = {
  '/': 'recipes',
  '/photos': 'photos',
  '/camera': 'camera',
  '/settings': 'settings',
};

/** `path`: the page itself, also where it lies on top of another one. */
export const usePlace = create<{ place: Place; path: string }>(() => ({ place: 'recipes', path: '/' }));

/** Somebody has gone somewhere. */
export function goneTo(path: string): void {
  const place = PATHS[path];
  usePlace.setState(place === undefined ? { path } : { path, place });
}
