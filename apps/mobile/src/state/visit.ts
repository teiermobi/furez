import { create } from 'zustand';
import { errand, LEFT_MS, nextVisit, NOBODY, type Visit, type VisitEvent } from '../core/visit';
import { useCamera } from './camera';
import { useApp } from './library';
import { useLink } from './link';
import { closePhotos, openPhotos, usePhotos } from './photos';
import { usePlace } from './place';

/*
 * The photos of the camera open because somebody comes to their page, and close because they leave it. What is to be done
 * when is decided in core/visit.ts; here it is told what has happened, and does it.
 */

export const useVisit = create<Visit>(() => NOBODY);

const { getState: visit, setState: set } = useVisit;

let front = true;
/** When the app was left last, and when the photos were asked for last. */
let [leftAt, askedAt] = [0, 0];
let leaving: ReturnType<typeof setTimeout> | undefined;

function happened(event: VisitEvent): void {
  set(nextVisit(visit(), event));
  act();
}

function act(): void {
  const { stage, available, fetching } = usePhotos.getState();
  const { work, trialReturned } = useCamera.getState();
  const ready = available && useApp.getState().preferences.paired && !trialReturned && work === undefined;
  switch (errand(visit(), { front, ready, stage, fetching: fetching !== undefined })) {
    case 'open':
      askedAt = Date.now();
      void openPhotos();
      break;
    case 'close':
      void closePhotos();
      break;
    case undefined:
  }
}

/** Looks after the photos from now on. Returns the way to stop. */
export function followVisits(): () => void {
  const ends = [
    usePlace.subscribe(({ place }, { place: before }) => {
      if (place === before) return;
      clearTimeout(leaving);
      if (place === 'photos') happened({ is: 'came' });
      else if (before === 'photos') {
        happened({ is: 'left', toCamera: place === 'camera' });
        leaving = setTimeout(() => {
          happened({ is: 'gone' });
        }, LEFT_MS);
      }
    }),
    usePhotos.subscribe((now, before) => {
      const { problem } = now;
      if (now.stage === 'closed' && problem !== undefined && problem !== before.problem) {
        // iOS lets nothing open while somebody looks at another app. That is no failure: it goes on when they are back.
        const wasLeft = problem === 'DISCONNECTED' && (!front || leftAt > askedAt);
        if (wasLeft || before.total !== undefined) happened({ is: 'lost' });
        else happened({ is: 'failed', kind: problem });
      } else act();
    }),
    useCamera.subscribe(act),
    // It can only be called or found to be silent when Bluetooth is on.
    useLink.subscribe(({ phase }) => {
      if (visit().forBluetooth && ['calling', 'silent', 'here'].includes(phase)) happened({ is: 'heard' });
    }),
    useApp.subscribe((now, before) => {
      if (now.preferences.paired !== before.preferences.paired) act();
    }),
  ];
  return () => {
    clearTimeout(leaving);
    for (const end of ends) end();
  };
}

/** The app is in front, or has gone into the background. */
export function visitSeen(inFront: boolean): void {
  if (!inFront) {
    front = false;
    leftAt = Date.now();
    return;
  }
  const away = front ? 0 : Date.now() - leftAt;
  front = true;
  happened({ is: 'front', away });
}

/** Enough of them. */
export function endPhotos(): void {
  happened({ is: 'ended' });
  void closePhotos();
}

/** They are wanted once more, after somebody has closed them or something was in the way. */
export function againPhotos(): void {
  happened({ is: 'came' });
}
