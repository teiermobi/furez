/*
 * The one colour of the app. The same six as in the camera's own setting "Akzentfarbe", so the app can wear what the
 * camera wears.
 */
export const ACCENTS = [
  { id: 'gold', name: 'Gold', color: '#c9a86a' },
  { id: 'red', name: 'Rot', color: '#d8432f' },
  { id: 'orange', name: 'Orange', color: '#e08a3c' },
  { id: 'green', name: 'Grün', color: '#8fae7c' },
  { id: 'blue', name: 'Blau', color: '#7fa6cf' },
  { id: 'white', name: 'Weiß', color: '#f3ead6' },
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];

const KEY = 'frs.accent';

export function savedAccent(): AccentId {
  const stored = localStorage.getItem(KEY);
  return ACCENTS.find((entry) => entry.id === stored)?.id ?? 'gold';
}

export function saveAccent(id: AccentId): void {
  localStorage.setItem(KEY, id);
}

/** Colours the whole app; styles.css reads it as `--color-accent`. */
export function wearAccent(id: AccentId): void {
  const entry = ACCENTS.find((candidate) => candidate.id === id) ?? ACCENTS[0];
  document.documentElement.style.setProperty('--accent', entry.color);
}
