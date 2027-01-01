import type { CameraError } from '@frs/application';
import { create } from 'zustand';
import { Keeper, type LinkDeps, type LinkPhase } from '../core/link';

/*
 * The camera connects by itself while somebody looks at the app. Only the connection is meant here: what the camera is
 * asked is up to the pages.
 */

interface LinkState {
  phase: LinkPhase;
  /** Why it is not called any more, when somebody has to do something first. */
  problem: CameraError | undefined;
  /** Somebody has sent the camera away. It stays away until they want something from it, or start the app again. */
  letGo: boolean;
}

export const useLink = create<LinkState>(() => ({ phase: 'idle', problem: undefined, letGo: false }));

const { getState: link, setState: set } = useLink;

interface Ties extends Omit<LinkDeps, 'changed' | 'now'> {
  /** Nothing else is going on between phone and camera. */
  free: () => boolean;
  /** The connection must not end from this side now. */
  holds: () => boolean;
  /** True once the app has been in the background for so many seconds. */
  away: (seconds: number) => Promise<boolean>;
  came: () => void;
}

/** How often somebody looks whether the camera is still there. */
const LOOK_MS = 1500;
/** So long the connection outlives a look at another app. A camera has only one: the Mac would wait in vain for it. */
const PATIENCE_S = 20;

let ties: Ties | undefined;
let keeper: Keeper | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
/** How many are busy with the camera in several steps, with pauses nobody else may use. */
let busy = 0;

/** Takes care of this camera from now on, and of no other. */
export function tie(next: Ties): void {
  ties = next;
  const own = new Keeper({
    ...next,
    wanted: () => !link().letGo && busy === 0 && next.wanted(),
    now: Date.now,
    changed: (phase, problem) => {
      if (keeper !== own) return;
      set({ phase, problem });
      if (phase === 'here') next.came();
    },
  });
  keeper = own;
  set({ phase: 'idle', problem: undefined, letGo: false });
  if (timer !== undefined) void tend();
}

/** Before the camera is changed for another one. */
export async function untie(): Promise<void> {
  const own = keeper;
  keeper = undefined;
  ties = undefined;
  await own?.stop();
}

async function tend(): Promise<void> {
  if (ties?.free()) await keeper?.tend();
}

/** Somebody looks at the app, or does not any more. A message of iOS over the app changes nothing. */
export function seen(inFront: boolean): void {
  clearInterval(timer);
  timer = undefined;
  if (inFront) {
    // Whatever was in the way may be gone: they come from the settings of the phone, or have taken the camera out.
    if (link().phase !== 'refused') keeper?.forgive();
    timer = setInterval(() => void tend(), LOOK_MS);
    void tend();
  } else void leave();
}

async function leave(): Promise<void> {
  const own = ties;
  // Asked first: that also gives the app the time it needs in the background.
  const away = own?.away(PATIENCE_S);
  // What nobody waits for shall not connect there.
  if (own?.free()) await keeper?.stop();
  if (!(await away) || own !== ties) return;
  if (own?.free() && !own.holds()) await own.hangUp();
}

/** The connection is needed for something. Says whether the camera has been silent until now. */
export async function makeRoom(): Promise<boolean> {
  return (await keeper?.makeRoom()) ?? false;
}

/** Until the answer is called, the camera is not called by itself. */
export function occupy(): () => void {
  busy += 1;
  let over = false;
  return () => {
    if (!over) busy -= 1;
    over = true;
  };
}

/** Somebody has sent the camera away. */
export async function letGo(): Promise<void> {
  set({ letGo: true });
  await keeper?.stop();
}

/** Somebody wants the camera again, or has done what was asked of them. */
export function wantBack(): void {
  set({ letGo: false });
  keeper?.forgive();
  if (timer !== undefined) void tend();
}
