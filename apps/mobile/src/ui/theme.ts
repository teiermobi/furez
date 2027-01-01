import { Platform } from 'react-native';
import type { AccentId } from '../core/stores';
import { useApp } from '../state/library';

/** The colours of the camera interface: black, a warm off-white in four strengths, one accent. */
export const COLOR = {
  black: '#000000',
  chalk: '#f3ead6',
  plain: '#cfcac0',
  dim: '#9a9388',
  faint: '#7d776d',
  line: '#35312a',
  lineStrong: '#5a554d',
  raised: '#100f0d',
  /** What belongs together lies on it, as on the system's bar. */
  surface: '#151412',
  /** What is chosen on a surface. */
  pill: '#2a2722',
  warn: '#e8825c',
} as const;

export const ACCENTS: Readonly<Record<AccentId, string>> = {
  gold: '#c9a86a',
  red: '#d8432f',
  orange: '#e08a3c',
  green: '#8fae7c',
  blue: '#7fa6cf',
  white: '#f3ead6',
};

export const useAccent = (): string => ACCENTS[useApp((state) => state.preferences.accent)];

/** The distance of everything to the edge of the screen. */
export const MARGIN = 28;
/** Where a list runs out softly instead of being cut off (points). */
export const SOFT = 26;
/** Everything with a surface is round, as the system's bar is: the larger, the rounder. */
export const CORNER = { photo: 36, sheet: 32, bar: 27, tile: 19, thumb: 18, grid: 16 } as const;
/** Nothing that can be tapped is smaller. */
export const TARGET = 44;
export const FADE_MS = 260;

/** iOS knows a font by its PostScript name, Android by its file name. */
export const FONT = {
  regular: Platform.select({ ios: 'Geist-Regular', default: 'Geist_400Regular' }),
  medium: Platform.select({ ios: 'Geist-Medium', default: 'Geist_500Medium' }),
} as const;

/** Text grows with the phone's setting, up to where the layout still holds. */
export const LARGEST_TEXT = 1.4;
export const LARGEST_DIAL_TEXT = 1.15;

/** Lifts writing off a photo without darkening it. */
export const ON_PHOTO = {
  textShadowColor: 'rgba(0,0,0,0.55)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 10,
} as const;
