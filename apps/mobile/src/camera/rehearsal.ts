import { Settings } from 'react-native';

/*
 * What the simulated camera is to do, said with launch arguments: `-camera off` or `-photosSay busy`. For test builds only,
 * so that every state of the app can be looked at without a camera.
 */

/** A camera that was paired and tried on an earlier day, and how it is found now. */
const STATES = ['known', 'off', 'late', 'noBluetooth', 'forgotten'] as const;
export type Rehearsed = (typeof STATES)[number];

const word = (name: string): string => String(Settings.get(name) ?? '');

/** `off`: until somebody switches it on. `late`: it comes on by itself after a while. */
export const rehearsed = (): Rehearsed | undefined => STATES.find((state) => state === word('camera'));

/** What goes wrong once on the way to the photos: `noJoin`, `noLocal` or `busy`. */
export const refusal = (): string => word('photosSay');

/** What becomes of the open way after a while: `back` or `gone`. */
export const breakdown = (): string => word('photosBreak');
