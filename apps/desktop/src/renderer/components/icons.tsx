import type { View } from '../lib/store';

/*
 * The line icons of the FUREZ interface, taken from its own drawings (images.py and icons.py of the interface): one
 * stroke, round ends, no fill. Something the camera has an icon for wears the same one here.
 */

/** Path and the size of the grid it is drawn on. */
const DRAWINGS = {
  // The start page of the camera's menu.
  image: [
    48,
    'M34.5 17.5C34.5 23.3 29.8 28 24 28C18.2 28 13.5 23.3 13.5 17.5C13.5 11.7 18.2 7 24 7C29.8 7 34.5 11.7 34.5 17.5ZM27.7 29.3C27.7 35.1 23 39.8 17.2 39.8C11.4 39.8 6.7 35.1 6.7 29.3C6.7 23.5 11.4 18.8 17.2 18.8C23 18.8 27.7 23.5 27.7 29.3ZM41.3 29.3C41.3 35.1 36.6 39.8 30.8 39.8C25 39.8 20.3 35.1 20.3 29.3C20.3 23.5 25 18.8 30.8 18.8C36.6 18.8 41.3 23.5 41.3 29.3Z',
  ],
  photo: [
    48,
    'M9 12L39 12C41.21 12 43 13.79 43 16L43 33C43 35.21 41.21 37 39 37L9 37C6.79 37 5 35.21 5 33L5 16C5 13.79 6.79 12 9 12ZM31.5 24.5C31.5 28.64 28.14 32 24 32C19.86 32 16.5 28.64 16.5 24.5C16.5 20.36 19.86 17 24 17C28.14 17 31.5 20.36 31.5 24.5Z',
  ],
  setup: [
    48,
    'M6 16L26.5 16M35.5 16C35.5 18.49 33.49 20.5 31 20.5C28.51 20.5 26.5 18.49 26.5 16C26.5 13.51 28.51 11.5 31 11.5C33.49 11.5 35.5 13.51 35.5 16ZM35.5 16L42 16M6 32L12.5 32M21.5 32C21.5 34.49 19.49 36.5 17 36.5C14.51 36.5 12.5 34.49 12.5 32C12.5 29.51 14.51 27.5 17 27.5C19.49 27.5 21.5 29.51 21.5 32ZM21.5 32L42 32',
  ],
  list: [48, 'M17 12.5L41 12.5M17 24L41 24M17 35.5L41 35.5M7 12.5L9 12.5M7 24L9 24M7 35.5L9 35.5'],
  playback: [48, 'M13 8L40 24L13 40Z'],
  time: [
    48,
    'M42 24C42 33.94 33.94 42 24 42C14.06 42 6 33.94 6 24C6 14.06 14.06 6 24 6C33.94 6 42 14.06 42 24ZM24 13L24 24L31.5 28.5',
  ],
  // The rest of its set.
  bluetooth: [24, 'M6.6 7.4L17.2 16.6L12 21L12 3L17.2 7.4L6.6 16.6'],
  card: [
    24,
    'M6.8 21L17.2 21C18.3 21 19 20.3 19 19.2L19 4.8C19 3.7 18.3 3 17.2 3L10 3L5 8L5 19.2C5 20.3 5.7 21 6.8 21ZM10.4 6.4L10.4 8.8M13 6.4L13 8.8M15.6 6.4L15.6 8.8',
  ],
  check: [24, 'M4.6 12.6L9.8 17.8L19.6 6.8'],
  next: [24, 'M9.6 5.2L16.4 12L9.6 18.8'],
  // What only a Mac app needs, drawn the same way.
  picture: [
    48,
    'M9 9L39 9C41.21 9 43 10.79 43 13L43 35C43 37.21 41.21 39 39 39L9 39C6.79 39 5 37.21 5 35L5 13C5 10.79 6.79 9 9 9ZM5 33L16.5 22L26 31L32 25.5L43 35M35.5 17.5C35.5 19.16 34.16 20.5 32.5 20.5C30.84 20.5 29.5 19.16 29.5 17.5C29.5 15.84 30.84 14.5 32.5 14.5C34.16 14.5 35.5 15.84 35.5 17.5Z',
  ],
  down: [24, 'M5.2 9.6L12 16.4L18.8 9.6'],
  close: [24, 'M6 6L18 18M18 6L6 18'],
  plus: [24, 'M12 5L12 19M5 12L19 12'],
  more: [24, 'M5.5 12L5.51 12M12 12L12.01 12M18.5 12L18.51 12'],
  undo: [24, 'M8.5 5L4.5 9L8.5 13M4.5 9L14 9C17.04 9 19.5 11.46 19.5 14.5C19.5 17.54 17.04 20 14 20L9.5 20'],
  redo: [24, 'M15.5 5L19.5 9L15.5 13M19.5 9L10 9C6.96 9 4.5 11.46 4.5 14.5C4.5 17.54 6.96 20 10 20L14.5 20'],
  star: [24, 'M12 3.6L14.6 8.9L20.4 9.7L16.2 13.8L17.2 19.6L12 16.9L6.8 19.6L7.8 13.8L3.6 9.7L9.4 8.9Z'],
  search: [
    24,
    'M17 10.5C17 14.09 14.09 17 10.5 17C6.91 17 4 14.09 4 10.5C4 6.91 6.91 4 10.5 4C14.09 4 17 6.91 17 10.5ZM15.2 15.2L20 20',
  ],
  import: [24, 'M12 4L12 15M7.5 10.8L12 15.3L16.5 10.8M4.5 19.5L19.5 19.5'],
  pipette: [
    24,
    'M13.4 6.8L17.2 10.6M11.6 8.6L15.4 12.4M12.5 7.7L16 4.2C16.9 3.3 18.4 3.3 19.4 4.3L19.7 4.6C20.7 5.6 20.7 7.1 19.8 8L16.3 11.5M12.6 9.6L5.2 17L4.4 19.6L7 18.8L14.4 11.4',
  ],
  sideways: [24, 'M8.6 7.2L3.8 12L8.6 16.8M15.4 7.2L20.2 12L15.4 16.8'],
} as const satisfies Record<string, readonly [number, string]>;

export type IconName = keyof typeof DRAWINGS;

/** One icon, `size` pixels large; the line is equally thin at every size. */
export function Icon({
  name,
  size = 20,
  line = 1.5,
  fill = false,
  className = '',
}: {
  name: IconName;
  size?: number;
  line?: number;
  fill?: boolean;
  className?: string;
}) {
  const [grid, path] = DRAWINGS[name];
  return (
    <svg
      viewBox={`0 0 ${grid} ${grid}`}
      width={size}
      height={size}
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={((name === 'more' ? line * 1.6 : line) * grid) / size}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${className}`}
    >
      <path d={path} />
    </svg>
  );
}

/** What stands for each place, in the sidebar and wherever it is meant. */
export const PLACE_ICONS: Record<View, IconName> = {
  library: 'image',
  collection: 'list',
  studio: 'picture',
  camera: 'photo',
  bluetooth: 'bluetooth',
  shots: 'playback',
  backups: 'time',
  interface: 'card',
  settings: 'setup',
};

/** The mark of FUREZ: the italic f of Newsreader Italic (SIL Open Font License 1.1), as on the camera. */
export function FurezMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 400" fill="currentColor" aria-hidden className={className}>
      <path d="M97 105L99 94L220 94L218 105L97 105ZM132 256C119 308 103 345 85 367C67 390 48 400 30 400C11 400 0 390 0 375C0 369 2 364 5 359C9 355 14 352 21 352C31 352 35 357 32 372C30 380 30 385 31 387C32 389 34 390 38 390C47 390 57 385 67 369C77 354 86 328 95 288L137 103C143 80 151 61 162 45C174 30 186 19 201 11C216 4 230 0 245 0C270 0 280 10 280 24C280 32 277 39 272 44C267 49 260 51 252 51C242 51 239 44 242 29C245 14 242 8 233 8C219 8 204 18 191 42C185 53 179 69 174 88L132 256Z" />
    </svg>
  );
}
