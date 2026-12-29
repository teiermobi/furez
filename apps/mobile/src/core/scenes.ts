/*
 * The photos a recipe is looked at on lie in a circle. `centre` is the one in the middle, `turn` how far the picture has
 * gone over to a neighbour: -1 is the one before, 1 the one after. It runs on the UI thread as well as in the tests.
 */

export function wrap(index: number, count: number): number {
  'worklet';
  return ((index % count) + count) % count;
}

/** How much of a scene is in the picture right now, from 0 to 1. */
export function nearness(index: number, centre: number, turn: number, count: number): number {
  'worklet';
  if (index === centre) return 1 - Math.abs(turn);
  return turn !== 0 && index === wrap(centre + Math.sign(turn), count) ? Math.abs(turn) : 0;
}

/** A flick counts as much as it would have moved in this time (s). */
const FLICK = 0.18;
const FAR_ENOUGH = 0.4;

/** Where a finger that lets go leaves the picture: back on the scene, or on one of its two neighbours. */
export function landing(turn: number, scenesPerSecond: number): -1 | 0 | 1 {
  'worklet';
  const aim = turn + scenesPerSecond * FLICK;
  // Whoever flicks back wants to stay, however far the picture has gone.
  if (aim > FAR_ENOUGH && turn >= 0) return 1;
  return aim < -FAR_ENOUGH && turn <= 0 ? -1 : 0;
}

/** The scene itself, then its neighbours, then the others: the order in which they are got ready. */
export function nearestFirst<T>(all: readonly T[], centre: number): T[] {
  const distance = (index: number): number => {
    const apart = Math.abs(index - centre);
    return Math.min(apart, all.length - apart);
  };
  return all
    .map((scene, index) => ({ scene, index }))
    .sort((a, b) => distance(a.index) - distance(b.index))
    .map(({ scene }) => scene);
}
