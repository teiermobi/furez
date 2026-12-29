import type { View } from './store';

/*
 * The places of the app, in the order and under the names the sidebar shows. Every view takes its title and its
 * line from here, so a place is called the same everywhere.
 *
 * What works without a camera stands under "Rezepte", what needs the camera or its card under "Kamera".
 */

export interface Place {
  view: View;
  /** Says what is behind it to someone who has never opened the app. */
  name: string;
  /** One line under the title of its view. */
  line: string;
}

export interface PlaceGroup {
  title: string;
  places: readonly Place[];
}

const SETTINGS: Place = {
  view: 'settings',
  name: 'Einstellungen',
  line: 'Akzentfarbe, Claude, Firmware und Angaben zur App',
};

export const PLACE_GROUPS: readonly PlaceGroup[] = [
  {
    title: 'Rezepte',
    places: [
      { view: 'library', name: 'Meine Rezepte', line: 'Ansehen, ändern, anlegen' },
      {
        view: 'studio',
        name: 'Rezept aus Fotos',
        line: 'Aus Fotos, deren Look du magst, entsteht ein Rezept',
      },
    ],
  },
  {
    title: 'Kamera',
    places: [
      {
        view: 'camera',
        name: 'Rezepte übertragen',
        line: 'Sehen, was auf der Kamera liegt, und neue Rezepte übertragen',
      },
      {
        view: 'shots',
        name: 'Fotos ansehen',
        line: 'Fotos von der Speicherkarte ansehen und auf den Mac kopieren',
      },
      {
        view: 'backups',
        name: 'Backups',
        line: 'Frühere Stände der Kamera-Einstellungen, zum Zurückspielen',
      },
      {
        view: 'interface',
        name: 'Oberfläche installieren',
        line: 'FUREZ in die Kamera einbauen oder aktualisieren',
      },
    ],
  },
];

const PLACES: readonly Place[] = PLACE_GROUPS.flatMap((group) => group.places);

/** A place by its view; Bluetooth is a way of transferring recipes, not a place of its own. */
export function placeOf(view: View): Place {
  const at = view === 'bluetooth' ? 'camera' : view;
  return PLACES.find((place) => place.view === at) ?? SETTINGS;
}

export function nameOf(view: View): string {
  return placeOf(view).name;
}

/** ⌘1, ⌘2 … down the sidebar, ⌘, for the settings, as in any Mac app. */
export function placeForKey(key: string): View | undefined {
  if (key === ',') return SETTINGS.view;
  return /^[1-9]$/.test(key) ? PLACES[Number(key) - 1]?.view : undefined;
}
