import { create } from 'zustand';
import { errand, LEFT_MS, nextVisit, NOBODY, type Visit, type VisitEvent } from '../core/visit';
import { useCamera } from './camera';
import { newPhotosFirst, useArrivals } from './arrivals';
import { useApp } from './library';
import { useLink } from './link';
import { closePhotos, openPhotos, restPhotos, usePhotos, wakePhotos } from './photos';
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
/** A new photo waits, or somebody has come back to the app, maybe because of one: it comes before those on the card. */
let giving: symbol | undefined;

function happened(event: VisitEvent): void {
  set(nextVisit(visit(), event));
  act();
}

function act(): void {
  const { stage, available, fetching, total, problem } = usePhotos.getState();
  const { work, trialReturned } = useCamera.getState();
  const { paired } = useApp.getState().preferences;
  const free = !trialReturned && work === undefined && giving === undefined;
  // What has failed in front of somebody waits for them.
  const ready = available && paired && free && (stage === 'closed' || problem === undefined);
  const listed = total !== undefined;
  switch (errand(visit(), { front, ready, stage, listed, fetching: fetching !== undefined })) {
    case 'open':
      askedAt = Date.now();
      void openPhotos();
      break;
    case 'wake':
      void wakePhotos().then((way) => {
        // Nobody has waited for it. The next picture somebody wants tries it again.
        if (!way.ok && usePhotos.getState().stage === 'resting')
          happened({ is: 'failed', kind: way.error.kind });
      });
      break;
    case 'rest':
      void restPhotos();
      break;
    case 'close':
      void closePhotos();
      break;
    case undefined:
  }
}

/** Lets a new photo through. What was read from the card stays in sight, and goes on after it. */
function newFirst(): void {
  const own = Symbol();
  giving = own;
  void newPhotosFirst(restPhotos).finally(() => {
    if (giving !== own) return;
    giving = undefined;
    act();
  });
}

/** Looks after the photos from now on. Returns the way to stop. */
export function followVisits(): () => void {
  const ends = [
    usePlace.subscribe(({ place }, { place: before }) => {
      if (place === before) return;
      clearTimeout(leaving);
      if (place === 'photos') {
        giving = undefined;
        happened({ is: 'came' });
      } else if (before === 'photos') {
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
      } else if (now.stage === 'open' && before.stage !== 'open') happened({ is: 'opened' });
      else act();
    }),
    useCamera.subscribe(act),
    useArrivals.subscribe((now, before) => {
      const isNews = now.wanted && now.waiting && !before.waiting;
      const { stage, fetching } = usePhotos.getState();
      if (isNews && front && giving === undefined && stage === 'open' && !fetching) newFirst();
    }),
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
  if (away > 0 && useArrivals.getState().wanted) newFirst();
  happened({ is: 'front', away });
}

/** Enough of them. */
export function endPhotos(): void {
  happened({ is: 'ended' });
  void closePhotos();
}

/** They are wanted once more, after somebody has closed them or something was in the way. */
export function againPhotos(): void {
  giving = undefined;
  happened({ is: 'came' });
}
