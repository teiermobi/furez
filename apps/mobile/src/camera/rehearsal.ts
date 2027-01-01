import { Settings } from 'react-native';

/*
 * What the simulated camera is to do, said with launch arguments: `-camera off` or `-photosSay busy`. For test builds only,
 * so that every state of the app can be looked at without a camera.
 */

/** A camera that was paired and tried on an earlier day, and how it is found now. */
const STATES = ['known', 'inMenu', 'off', 'late', 'noBluetooth', 'forgotten'] as const;
export type Rehearsed = (typeof STATES)[number];

const word = (name: string): string => String(Settings.get(name) ?? '');

/** `inMenu`: it hands out nothing for a while. `off`: until somebody switches it on. `late`: it comes on by itself after a while. */
export const rehearsed = (): Rehearsed | undefined => STATES.find((state) => state === word('camera'));

/** `-version new`: there is one the camera does not have. Otherwise a fresh app is told nothing at its first start. */
export const hasNews = (): boolean => word('version') === 'new';

/** What goes wrong once on the way to the photos: `noJoin`, `noLocal` or `busy`. */
export const refusal = (): string => word('photosSay');

/** What becomes of the open way after a while: `back` or `gone`. */
export const breakdown = (): string => word('photosBreak');

/** `-arrivals on`: new photos come by themselves. `away`: one is taken whenever somebody leaves the app. */
export const isArriving = (): boolean => word('arrivals') === 'on';
export const shootsAlone = (): boolean => word('arrivals') === 'away';

/** What goes wrong once when a new photo is fetched: `noJoin`, `noLocal` or `busy`. `slow`: it all takes its time. */
export const arrivalRefusal = (): string => word('arrivalsSay');
