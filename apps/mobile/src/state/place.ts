import { create } from 'zustand';

/** The four places of the bar. Pages on top of them belong to the one below. */
export type Place = 'recipes' | 'photos' | 'camera' | 'settings';

const PATHS: Readonly<Record<string, Place>> = {
  '/': 'recipes',
  '/photos': 'photos',
  '/camera': 'camera',
  '/settings': 'settings',
};

export const usePlace = create<{ place: Place }>(() => ({ place: 'recipes' }));

/** Somebody has gone somewhere. */
export function goneTo(path: string): void {
  const place = PATHS[path];
  if (place !== undefined) usePlace.setState({ place });
}
