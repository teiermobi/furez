import { create } from 'zustand';
import type { ArrivalProblem, ArrivalSource } from '../camera/arrival-source';
import { Attempts, SHOWN_MS, type ArrivalLook, type ArrivalStage } from '../core/arrival';
import { photoProblemText } from '../core/errors';
import { tell, useApp } from './library';
import { host, isOccupied, occupy, useLink } from './link';

/*
 * New photos come by themselves. The camera is asked for them only while somebody looks at the app and nothing else is going
 * on with it. Whoever wants it for something else gets it after the photo that is on its way; the others come later.
 */

/** A photo that has come. */
export interface Arrived {
  id: number;
  /** A copy for the screen. Nothing where iOS cannot show it. */
  picture: string | undefined;
  /** It is in the Photos app. */
  kept: boolean;
}

interface ArrivalsState extends Omit<ArrivalLook, 'linked'> {
  available: boolean;
  /** Somebody wants them. */
  wanted: boolean;
  /** What the switch is being turned to. */
  turning: boolean | undefined;
  /** iOS shows a message when one waits and the app is not in front. */
  messages: boolean;
  /** Everything that has come since the app was started, the newest one last. */
  came: readonly Arrived[];
  /** How many came the last time. Anew with every time. */
  brought: { count: number } | undefined;
  /** Presses the shutter of the simulated camera. */
  shoot: (() => void) | undefined;
}

const EMPTY = {
  stage: 'closed',
  waiting: false,
  at: 1,
  count: 1,
  round: 0,
  shown: false,
} as const satisfies Omit<ArrivalLook, 'linked'>;

export const useArrivals = create<ArrivalsState>(() => ({
  ...EMPTY,
  available: false,
  wanted: false,
  turning: undefined,
  messages: true,
  came: [],
  brought: undefined,
  shoot: undefined,
}));

const { getState: arrivals, setState: set } = useArrivals;

/** How often it is looked whether the way is free, as long as one waits. */
const LOOK_MS = 500;
/** More than these nobody looks through here. */
const MOST = 60;

let source: ArrivalSource | undefined;
let stopListening: (() => void) | undefined;
/** Nothing else is going on between phone and camera. */
let isFree: () => boolean = () => false;
let bringing: Promise<void> | undefined;
/** Somebody else wants the camera. */
let madeWay = false;
let timer: ReturnType<typeof setInterval> | undefined;
let fading: ReturnType<typeof setTimeout> | undefined;
const attempts = new Attempts();
let counted = 0;
/** How many are left on the camera, as far as it has said so. */
let left = 1;

/** Takes the photos of this camera from now on, and of no other. */
export async function takeArrivals(next: ArrivalSource | undefined, free: () => boolean): Promise<void> {
  stopListening?.();
  clearTimeout(fading);
  source = next;
  isFree = free;
  attempts.forgive();
  left = 1;
  set({ ...EMPTY, available: next !== undefined, wanted: false, came: [], shoot: next?.shoot });
  stopListening = next?.listen({ report, stage: enter, progress, arrived });
  sayIt();
  await look();
}

/** What the phone knows about it. Asks nobody. */
async function look(): Promise<void> {
  const own = source;
  const state = await own?.state();
  if (!state || own !== source) return;
  set(state);
  consider();
}

/** The message speaks the language of the app. */
function sayIt(): void {
  const { title, text } = useApp.getState().t.arrivals.message;
  source?.say(title, text);
}
useApp.subscribe((now, before) => {
  if (now.t !== before.t) sayIt();
});

/** Somebody has turned the switch. iOS asks them for what it takes only now. */
export async function wantArrivals(on: boolean): Promise<void> {
  const own = source;
  if (!own || arrivals().turning !== undefined) return;
  set({ turning: on });
  try {
    if (on) {
      const allowed = await own.allow();
      if (!allowed.ok) {
        tell(useApp.getState().t.photos.denied);
        return;
      }
      sayIt();
    }
    await own.want(on);
  } finally {
    await look();
    set({ turning: undefined });
  }
}

useLink.subscribe((now, before) => {
  if (!now.front || before.front) return;
  attempts.forgive();
  // Somebody has opened the app: messages may be allowed by now, and one may have been reported while nobody looked.
  void look();
});

/** So long somebody who comes back gives a new photo the way, when it does not get going. */
const HEAD_START_MS = 8_000;
/** Whoever has so many of them waiting has not come back for a new one. */
const FEW = 5;

/** Brings what is new before anything else. Resolves once nothing new waits on the camera, or nothing comes of it. */
export async function newPhotosFirst(makeWay: () => Promise<void>): Promise<void> {
  await look();
  const isNew = (): boolean => arrivals().wanted && arrivals().waiting && left <= FEW;
  if (!isNew()) return;
  await makeWay();
  const start = Date.now();
  await new Promise<void>((resolve) => {
    const seen = setInterval(check, LOOK_MS);
    function check(): void {
      if (bringing ? left <= FEW : isNew() && Date.now() - start < HEAD_START_MS) return;
      clearInterval(seen);
      resolve();
    }
    check();
  });
}

function report(waiting: boolean): void {
  if (waiting) attempts.forgive();
  // It says that some wait, and not how many.
  left = waiting ? Math.max(1, left) : 0;
  set({ waiting });
  consider();
}

/** Somebody would like to have it now. */
export function againArrivals(): void {
  attempts.forgive();
  consider();
}

/** Brings what waits, now or as soon as nothing is in the way. */
function consider(): void {
  const { wanted, waiting } = arrivals();
  const { front, phase } = useLink.getState();
  if (!front || !wanted || !waiting) {
    clearInterval(timer);
    timer = undefined;
    return;
  }
  timer ??= setInterval(consider, LOOK_MS);
  if (bringing || phase !== 'here' || isOccupied() || !isFree() || !attempts.may(Date.now())) return;
  bringing = bring().finally(() => (bringing = undefined));
}

async function bring(): Promise<void> {
  const own = source;
  if (!own) return;
  const over = occupy();
  madeWay = false;
  clearTimeout(fading);
  set({ stage: 'network', at: 1, count: 1, round: 0, shown: false });
  try {
    const answer = await own.fetch();
    const { waiting } = await own.state();
    if (own !== source) return;
    const came = answer.ok ? answer.value : 0;
    set({ stage: 'closed', waiting, ...(came > 0 ? { brought: { count: came } } : {}) });
    if (came > 0) attempts.forgive();
    else if (!hasMadeWay() && (!answer.ok || waiting)) failed(answer.ok ? undefined : answer.error);
  } finally {
    over();
  }
}

/** It may have changed in the meantime. */
const hasMadeWay = (): boolean => madeWay;

function failed({ kind, message }: ArrivalProblem = { kind: '', message: '' }): void {
  if (attempts.failed(kind, message, Date.now())) tell(photoProblemText(kind, useApp.getState().t));
}

function enter(stage: ArrivalStage): void {
  // The end is the answer. News of it may come later than that.
  if (bringing && arrivals().stage !== 'closed' && stage !== 'closed') set({ stage });
}

function progress(at: number, count: number): void {
  left = count - at + 1;
  if (arrivals().stage === 'closed' || (at === arrivals().at && count === arrivals().count)) return;
  set({ at, count });
}

function arrived(picture: string | undefined, kept: boolean): void {
  counted += 1;
  left -= 1;
  const { came, round } = arrivals();
  set({ came: [...came, { id: counted, picture, kept }].slice(-MOST), round: round + 1, shown: true });
  clearTimeout(fading);
  fading = setTimeout(() => {
    set({ shown: false });
  }, SHOWN_MS);
  if (!kept) tell(useApp.getState().t.arrivals.notKept);
}

host(async () => {
  if (!bringing) return;
  madeWay = true;
  await source?.enough();
  await bringing;
});
