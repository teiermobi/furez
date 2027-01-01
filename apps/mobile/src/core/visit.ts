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
  /** The way did not open, or did not open again. */
  | { is: 'failed'; kind: string }
  /** The way is open. */
  | { is: 'opened' }
  /** Bluetooth is on. */
  | { is: 'heard' }
  /** The app is in front again, after so many milliseconds. */
  | { is: 'front'; away: number };

/** Whoever looks for something on another page finds the camera still there. After that the phone has its own Wi-Fi back. */
export const LEFT_MS = 90_000;
/** Whoever opens the app after that wants something new. The camera's Wi-Fi does not open by itself then. */
export const LONG_AWAY_MS = 10 * 60_000;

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
    case 'opened':
      return visit.present ? { ...visit, wished: true } : visit;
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
  /** The pictures are there, whatever has become of the connection. */
  listed: boolean;
  /** Pictures are on their way to the phone. */
  fetching: boolean;
}

/**
 * What is to be done now. `wake`: the connection has ended or was given away, and somebody looks at the pictures. It comes
 * back before they ask for the next one. `rest`: the camera is wanted for something else, or nobody looks any more. What
 * was read stays.
 */
export function errand(
  { present, wished }: Visit,
  { front, ready, stage, listed, fetching }: VisitInput,
): 'open' | 'wake' | 'rest' | 'close' | undefined {
  if (present) {
    if (!wished || !front || !ready) return undefined;
    return stage === 'closed' ? 'open' : stage === 'resting' ? 'wake' : undefined;
  }
  if (stage === 'closed' || stage === 'resting' || fetching) return undefined;
  // On the way there iOS and the camera would ask somebody who looks at something else.
  if (!listed) return 'close';
  return wished ? undefined : 'rest';
}
