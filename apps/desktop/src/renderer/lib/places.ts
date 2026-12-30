import type { Strings } from '../../shared/i18n';
import type { View } from './store';

/*
 * The places of the app, in the order the sidebar shows. Every view takes its title and its line from here, so a
 * place is called the same everywhere.
 *
 * What works without a camera stands under "Recipes", what needs the camera or its card under "Camera".
 */

type PlaceView = Exclude<View, 'bluetooth'>;

export interface Place {
  /** Says what is behind it to someone who has never opened the app. */
  name: string;
  /** One line under the title of its view. */
  line: string;
}

export const PLACE_GROUPS = [
  { id: 'recipes', views: ['library', 'collection', 'studio'] },
  { id: 'camera', views: ['camera', 'shots', 'backups', 'interface'] },
] as const satisfies readonly { id: keyof Strings['places']; views: readonly PlaceView[] }[];

const PLACES: readonly PlaceView[] = PLACE_GROUPS.flatMap((group) => group.views);

/** A place by its view; Bluetooth is a way of transferring recipes, not a place of its own. */
export function placeOf(view: View, { places }: Strings): Place {
  return view === 'bluetooth' || view === 'camera' ? places.transfer : places[view];
}

export function nameOf(view: View, t: Strings): string {
  return placeOf(view, t).name;
}

/** ⌘1, ⌘2 … down the sidebar, ⌘, for the settings, as in any Mac app. */
export function placeForKey(key: string): View | undefined {
  if (key === ',') return 'settings';
  return /^[1-9]$/.test(key) ? PLACES[Number(key) - 1] : undefined;
}
