import type { PhotoStage } from '../camera/photo-source';

/** Somebody at the page with the photos on the camera: that they come there is all it takes. */
export interface Visit {
  /** The page is the one they have chosen, or a picture lies on top of it. */
  present: boolean;
  /** The photos are wanted. They open as soon as nothing is in the way, and open again after a loss. */
  wished: boolean;
  /** Only Bluetooth was missing. It can be switched on without leaving the app. */
  forBluetooth: boolean;
}

export type VisitEvent =
  | { is: 'came' }
  /** To another page. `toCamera`: to the one that needs the camera for itself. */
  | { is: 'left'; toCamera: boolean }
  /** They have been on another page for `LEFT_MS`. */
  | { is: 'gone' }
  /** They have said that it is enough. */
  | { is: 'ended' }
  /** The way was open and is closed: the camera has other pictures now, or was away for too long. */
  | { is: 'lost' }
  /** The way did not open. */
  | { is: 'failed'; kind: string }
  /** Bluetooth is on. */
  | { is: 'heard' }
  /** The app is in front again, after so many milliseconds. */
  | { is: 'front'; away: number };

/** Whoever looks for something on another page and comes back finds the photos as they were. */
export const LEFT_MS = 20_000;
/** Whoever opens the app after that wants something new. The camera's Wi-Fi does not open by itself then. */
export const LONG_AWAY_MS = 10 * 60_000;

/** The pictures are there, whatever has become of the connection. */
const OPENED: readonly PhotoStage[] = ['open', 'resting', 'again'];

export const NOBODY: Visit = { present: false, wished: false, forBluetooth: false };

export function nextVisit(visit: Visit, event: VisitEvent): Visit {
  switch (event.is) {
    case 'came':
      return { present: true, wished: true, forBluetooth: false };
    case 'left':
      return { ...visit, present: false, wished: visit.wished && !event.toCamera };
    case 'gone':
      return visit.present ? visit : NOBODY;
    case 'ended':
      return { ...visit, wished: false, forBluetooth: false };
    case 'lost':
      return visit;
    case 'failed':
      return { ...visit, wished: false, forBluetooth: event.kind === 'BLUETOOTH_OFF' };
    case 'heard':
      return visit.forBluetooth ? { ...visit, wished: true, forBluetooth: false } : visit;
    case 'front':
      return event.away > LONG_AWAY_MS ? { ...visit, wished: false, forBluetooth: false } : visit;
  }
}

export interface VisitInput {
  /** The app is in front. */
  front: boolean;
  /** The camera is paired, and nothing else is going on with it. */
  ready: boolean;
  stage: PhotoStage;
  /** Pictures are on their way to the phone. */
  fetching: boolean;
}

/** What is to be done now. */
export function errand(
  { present, wished }: Visit,
  { front, ready, stage, fetching }: VisitInput,
): 'open' | 'close' | undefined {
  if (present && wished && front && ready && stage === 'closed') return 'open';
  if (present || stage === 'closed' || fetching) return undefined;
  // What is open waits for a moment. On the way there iOS and the camera would ask somebody who looks at something else.
  return wished && OPENED.includes(stage) ? undefined : 'close';
}
