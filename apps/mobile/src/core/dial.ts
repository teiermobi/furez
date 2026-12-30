/**
 * The place on a row of things: `position` is a number, not an index. 1.4 is the second one, almost half on its way to
 * the third. All of this runs on the UI thread as well as in the tests.
 */

export function clampIndex(value: number, count: number): number {
  'worklet';
  return Math.min(Math.max(count - 1, 0), Math.max(0, value));
}

/** A spring without any swing: it arrives, and that is that. */
export const DETENT = { mass: 1, stiffness: 225, damping: 30 } as const;

/*
 * The film dial. A flick goes one name on, however hard it was; only a finger that pulls slowly goes further, as far as
 * it pulls. Nothing goes on by itself once the finger has left.
 */

/** A finger has a direction once it has gone so far (points). */
export const DECIDED = 8;
/** A thumb that goes up draws a curve: a little across still means up or down. */
const CURVE = 1.2;

/** Up or down, and not to the side. A hard flick may have gone far to both before anyone hears of it. */
export function upright(across: number, down: number): boolean {
  'worklet';
  return Math.abs(down) * CURVE >= Math.abs(across);
}

/** A finger flicks until it has been down this long (ms) and is slower than this (names per second). */
const FLICK_MS = 250;
const FLICK_SPEED = 5;
/** Nobody flicks for longer than this (ms). */
const LONGEST_FLICK_MS = 700;
/** A flick takes the names along as far as this and no further: the next one is always still ahead. */
const FIRM = 0.6;
const FURTHEST = 0.85;
/** Whoever has come back this close (names) to where the finger came down has changed nothing. */
const NOTHING = 0.05;
/** Faster than this (names per second) a finger that lets go wants to get to the next name. */
const ON_ITS_WAY = 1.2;
/** Beyond the ends the names follow a finger only this much. */
const BEYOND = 0.3;

/** A finger on the dial. All of it counts in names. */
export interface Grip {
  /** The name the movement began on, or was on its way to. */
  from: number;
  /** Where the dial and the finger were when it began to follow. */
  at: number;
  finger: number;
  /** It pulls now, and does not flick. */
  pulls: boolean;
}

/** How far the names follow a flick over so many names. */
export function held(pulled: number): number {
  'worklet';
  const far = Math.abs(pulled);
  if (far <= FIRM) return pulled;
  const more = FURTHEST - FIRM;
  return Math.sign(pulled) * (FIRM + more * (1 - Math.exp((FIRM - far) / more)));
}

/** The ends of the row give way a little, and no more. */
export function withinEnds(position: number, count: number): number {
  'worklet';
  const inside = clampIndex(position, count);
  return inside + (position - inside) * BEYOND;
}

/** Where the dial stands under a finger that has been there for so long (ms). */
export function follow(
  grip: Grip,
  shown: number,
  { finger, lasted, namesPerSecond }: { finger: number; lasted: number; namesPerSecond: number },
  count: number,
): { grip: Grip; at: number } {
  'worklet';
  const pulls =
    grip.pulls || lasted > LONGEST_FLICK_MS || (lasted > FLICK_MS && Math.abs(namesPerSecond) < FLICK_SPEED);
  // From here on it goes along with the finger, from where it is: nothing jumps.
  const now = pulls && !grip.pulls ? { ...grip, pulls, at: shown, finger } : grip;
  const gone = finger - now.finger;
  return { grip: now, at: withinEnds(now.at + (pulls ? gone : held(gone)), count) };
}

/**
 * The name on which the dial comes to rest when the finger leaves it. For a flick only its direction counts, from where
 * the finger came down: the shortest ones are over before the dial has moved, and the next one can come while it is
 * still on its way.
 */
export function restingName(
  { from, pulls }: Grip,
  at: number,
  { finger, namesPerSecond }: { finger: number; namesPerSecond: number },
  count: number,
): number {
  'worklet';
  const gone = pulls ? at - from : finger;
  // Whoever moves back before letting go wants to stay.
  const back = gone * namesPerSecond < 0 && Math.abs(namesPerSecond) > ON_ITS_WAY;
  if (!pulls) return clampIndex(back || Math.abs(gone) < NOTHING ? from : from + Math.sign(gone), count);
  const goesOn = Math.abs(gone) < 1 && !back && Math.abs(namesPerSecond) > ON_ITS_WAY;
  return clampIndex(goesOn ? from + Math.sign(gone) : Math.round(at), count);
}

/**
 * How fast a finger was when it let go. A short hard flick can be over after a single report, and then the system knows
 * no speed: the way and the time (ms) tell it.
 */
export function speedAtEnd(way: number, lasted: number, reported: number): number {
  'worklet';
  if (lasted > FLICK_MS || way * reported < 0) return reported;
  const average = (way / Math.max(lasted, 1)) * 1000;
  return Math.abs(reported) < Math.abs(average) ? average : reported;
}

/** What lies at a position in a row of number lists: one of them, or the mixture of the two around it. */
export function mixedAt(rows: readonly number[][], position: number): number[] {
  'worklet';
  const inside = clampIndex(position, rows.length);
  const from = Math.floor(inside);
  const here = rows[from] ?? [];
  const next = rows[from + 1];
  const part = inside - from;
  if (part === 0 || !next) return here;
  // Rests on each of them and moves quickly in between.
  const amount = part * part * (3 - 2 * part);
  return here.map((value, at) => value + ((next[at] ?? value) - value) * amount);
}

/** Closer than this nobody sees a difference: a tenth of one step of 255. */
const SAME = 0.0004;

/**
 * One step of a soft approach: after `passed` ms `shown` has come nearer to `aim`, by two thirds of the way in every
 * `softness` ms. Returns `aim` itself once there is nothing left to see.
 */
export function approach(shown: number[], aim: number[], passed: number, softness: number): number[] {
  'worklet';
  const left = Math.exp(-passed / softness);
  const next = shown.map((value, at) => {
    const to = aim[at] ?? value;
    return to + (value - to) * left;
  });
  return next.every((value, at) => Math.abs((aim[at] ?? value) - value) <= SAME) ? aim : next;
}
