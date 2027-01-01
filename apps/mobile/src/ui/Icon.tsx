import Svg, { Path } from 'react-native-svg';
import { COLOR } from './theme';

/*
 * The line icons of the FUREZ interface, from its own drawings: one stroke, round ends, no fill. The Mac app has the
 * same ones in components/icons.tsx.
 */
const DRAWINGS = {
  image: [
    48,
    'M34.5 17.5C34.5 23.3 29.8 28 24 28C18.2 28 13.5 23.3 13.5 17.5C13.5 11.7 18.2 7 24 7C29.8 7 34.5 11.7 34.5 17.5ZM27.7 29.3C27.7 35.1 23 39.8 17.2 39.8C11.4 39.8 6.7 35.1 6.7 29.3C6.7 23.5 11.4 18.8 17.2 18.8C23 18.8 27.7 23.5 27.7 29.3ZM41.3 29.3C41.3 35.1 36.6 39.8 30.8 39.8C25 39.8 20.3 35.1 20.3 29.3C20.3 23.5 25 18.8 30.8 18.8C36.6 18.8 41.3 23.5 41.3 29.3Z',
  ],
  photo: [
    48,
    'M9 12L39 12C41.21 12 43 13.79 43 16L43 33C43 35.21 41.21 37 39 37L9 37C6.79 37 5 35.21 5 33L5 16C5 13.79 6.79 12 9 12ZM31.5 24.5C31.5 28.64 28.14 32 24 32C19.86 32 16.5 28.64 16.5 24.5C16.5 20.36 19.86 17 24 17C28.14 17 31.5 20.36 31.5 24.5Z',
  ],
  pictures: [
    48,
    'M9 16L39 16C41.21 16 43 17.79 43 20L43 36C43 38.21 41.21 40 39 40L9 40C6.79 40 5 38.21 5 36L5 20C5 17.79 6.79 16 9 16ZM11 8.5L37 8.5M5.5 34L16 25.5L25 33L31.5 28L42.5 36',
  ],
  view: [
    48,
    'M11 9L37 9C39.21 9 41 10.79 41 13L41 35C41 37.21 39.21 39 37 39L11 39C8.79 39 7 37.21 7 35L7 13C7 10.79 8.79 9 11 9ZM7.5 33L17.5 23L26.5 32L32 27L40.5 34.5',
  ],
  list: [48, 'M17 12.5L41 12.5M17 24L41 24M17 35.5L41 35.5M7 12.5L9 12.5M7 24L9 24M7 35.5L9 35.5'],
  /** Many recipes at once. */
  collection: [
    48,
    'M12 8L17 8C19.21 8 21 9.79 21 12L21 17C21 19.21 19.21 21 17 21L12 21C9.79 21 8 19.21 8 17L8 12C8 9.79 9.79 8 12 8ZM31 8L36 8C38.21 8 40 9.79 40 12L40 17C40 19.21 38.21 21 36 21L31 21C28.79 21 27 19.21 27 17L27 12C27 9.79 28.79 8 31 8ZM12 27L17 27C19.21 27 21 28.79 21 31L21 36C21 38.21 19.21 40 17 40L12 40C9.79 40 8 38.21 8 36L8 31C8 28.79 9.79 27 12 27ZM31 27L36 27C38.21 27 40 28.79 40 31L40 36C40 38.21 38.21 40 36 40L31 40C28.79 40 27 38.21 27 36L27 31C27 28.79 28.79 27 31 27Z',
  ],
  setup: [
    48,
    'M6 16L26.5 16M35.5 16C35.5 18.49 33.49 20.5 31 20.5C28.51 20.5 26.5 18.49 26.5 16C26.5 13.51 28.51 11.5 31 11.5C33.49 11.5 35.5 13.51 35.5 16ZM35.5 16L42 16M6 32L12.5 32M21.5 32C21.5 34.49 19.49 36.5 17 36.5C14.51 36.5 12.5 34.49 12.5 32C12.5 29.51 14.51 27.5 17 27.5C19.49 27.5 21.5 29.51 21.5 32ZM21.5 32L42 32',
  ],
  check: [24, 'M4.6 12.6L9.8 17.8L19.6 6.8'],
  next: [24, 'M9.6 5.2L16.4 12L9.6 18.8'],
  back: [24, 'M14.4 5.2L7.6 12L14.4 18.8'],
  close: [24, 'M6 6L18 18M18 6L6 18'],
  plus: [24, 'M12 5L12 19M5 12L19 12'],
  minus: [24, 'M5 12L19 12'],
  more: [24, 'M5.5 12L5.51 12M12 12L12.01 12M18.5 12L18.51 12'],
  undo: [24, 'M8.5 5L4.5 9L8.5 13M4.5 9L14 9C17.04 9 19.5 11.46 19.5 14.5C19.5 17.54 17.04 20 14 20L9.5 20'],
} as const satisfies Record<string, readonly [number, string]>;

export type IconName = keyof typeof DRAWINGS;

/** One icon, `size` points large; the line is equally thin at every size. */
export function Icon({
  name,
  size = 24,
  color = COLOR.chalk,
  line = 1.6,
}: {
  name: IconName;
  size?: number;
  color?: string;
  line?: number;
}) {
  const [grid, path] = DRAWINGS[name];
  return (
    <Svg viewBox={`0 0 ${grid} ${grid}`} width={size} height={size} accessible={false}>
      <Path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={((name === 'more' ? line * 1.6 : line) * grid) / size}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const F_OUTLINE =
  'M97 105L99 94L220 94L218 105L97 105ZM132 256C119 308 103 345 85 367C67 390 48 400 30 400C11 400 0 390 0 375C0 369 2 364 5 359C9 355 14 352 21 352C31 352 35 357 32 372C30 380 30 385 31 387C32 389 34 390 38 390C47 390 57 385 67 369C77 354 86 328 95 288L137 103C143 80 151 61 162 45C174 30 186 19 201 11C216 4 230 0 245 0C270 0 280 10 280 24C280 32 277 39 272 44C267 49 260 51 252 51C242 51 239 44 242 29C245 14 242 8 233 8C219 8 204 18 191 42C185 53 179 69 174 88L132 256Z';

/** The mark of FUREZ: the italic f of Newsreader Italic (SIL Open Font License 1.1), as on the camera. */
export function FurezMark({ height = 30, color = COLOR.chalk }: { height?: number; color?: string }) {
  return (
    <Svg viewBox="0 0 280 400" width={height * 0.7} height={height} accessible={false}>
      <Path d={F_OUTLINE} fill={color} />
    </Svg>
  );
}
