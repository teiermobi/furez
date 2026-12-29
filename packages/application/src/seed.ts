import { DEFAULT_SETTINGS, type NewRecipe, type RecipeSettings } from '@frs/domain';

/**
 * Three recipes to start with, one for each position of the film simulation dial (FS1–FS3). They fill an empty
 * library and the camera simulator.
 */
const base = (overrides: Partial<RecipeSettings>): RecipeSettings => ({
  ...structuredClone(DEFAULT_SETTINGS),
  ...overrides,
});

export const STARTER_RECIPES: readonly NewRecipe[] = [
  {
    name: 'Stadt am Tag',
    notes: 'Für Straße und Stadt: f/5.6–8 mit Zonenfokus auf 2–3 m.',
    tags: ['FS1', 'Farbe', 'Straße'],
    advice: { iso: 'AUTO1: 125–3200, min. 1/250 s', exposureCompensation: '−1/3' },
    settings: base({
      filmSimulation: 'classicChrome',
      grain: { strength: 'weak', size: 'small' },
      colorChrome: 'strong',
      colorChromeBlue: 'weak',
      whiteBalance: { mode: 'auto', shiftRed: 1, shiftBlue: -2 },
      dynamicRange: 'dr200',
      highlight: -1,
      shadow: 1,
      color: -1,
      sharpness: 1,
      noiseReduction: -2,
      clarity: 1,
    }),
  },
  {
    name: 'Weiches Portrait',
    notes: 'Für Gesichter in Farbe: f/2–2.8 für scharfe Augen.',
    tags: ['FS2', 'Farbe', 'Porträt'],
    advice: { iso: 'AUTO1: 125–3200, min. 1/250 s', exposureCompensation: '0 bis +1/3' },
    settings: base({
      filmSimulation: 'realaAce',
      colorChrome: 'weak',
      whiteBalance: { mode: 'auto', shiftRed: 1, shiftBlue: -1 },
      dynamicRange: 'dr200',
      highlight: -1,
      shadow: 0,
      color: 0,
      sharpness: 2,
      noiseReduction: -2,
      clarity: 1,
    }),
  },
  {
    name: 'Klares Schwarz',
    notes: 'Für Gesichter in Schwarzweiß: f/1.4–2, 0,6–0,8 m Abstand, weiches Licht.',
    tags: ['FS3', 'Schwarzweiß', 'Porträt'],
    advice: { iso: 'AUTO3: 125–800, min. 1/250 s', exposureCompensation: '0 bis +1/3' },
    settings: base({
      filmSimulation: 'monochromeYe',
      grain: { strength: 'weak', size: 'small' },
      dynamicRange: 'dr200',
      highlight: -1,
      shadow: 1,
      sharpness: 2,
      noiseReduction: -2,
      clarity: 3,
    }),
  },
];
