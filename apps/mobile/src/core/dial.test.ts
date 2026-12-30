import { describe, expect, it } from 'vitest';
import { follow, held, restingName, withinEnds, type Grip } from './dial';

const SPACING = 96;
const COUNT = 30;

/** A finger as the page sees it: `path` says how far it has gone (points, up is on) after so many ms. */
function rest(path: (ms: number) => number, lasts: number, from = 10): number {
  let grip: Grip = { from, at: from, finger: 0, pulls: false };
  let [at, last, namesPerSecond] = [from, 0, 0];
  for (let ms = 8; ms <= lasts; ms += 8) {
    const finger = path(ms) / SPACING;
    namesPerSecond = ((finger - last) / 8) * 1000;
    last = finger;
    ({ grip, at } = follow(grip, at, { finger, lasted: ms, namesPerSecond }, COUNT));
  }
  return restingName(grip, at, namesPerSecond, COUNT);
}
const straight = (length: number, lasts: number) => (ms: number) => (length * ms) / lasts;

describe('the film dial', () => {
  it('goes one name on for every flick, however hard it is', () => {
    for (const length of [12, 40, 90, 160, 300, 600])
      for (const lasts of [40, 80, 120, 200, 240]) {
        expect(rest(straight(length, lasts), lasts), `${String(length)} pt in ${String(lasts)} ms`).toBe(11);
        expect(rest(straight(-length, lasts), lasts)).toBe(9);
      }
  });

  it('takes a long fast swipe for a flick as well', () => {
    expect(rest(straight(300, 400), 400)).toBe(11);
    expect(rest(straight(-420, 600), 600)).toBe(9);
  });

  it('goes as far as a finger pulls that takes its time', () => {
    // About 200 points in a second: three names and a bit.
    expect(rest(straight(320, 1600), 1600)).toBe(13);
    expect(rest(straight(-200, 1000), 1000)).toBe(8);
  });

  it('comes back to where it was when it was hardly pulled', () => {
    expect(rest((ms) => Math.min(30, ms / 10), 900)).toBe(10);
  });

  it('stays when the finger thinks better of it', () => {
    expect(rest((ms) => (ms < 120 ? ms : 240 - ms), 200)).toBe(10);
  });

  it('ends at both ends', () => {
    expect(rest(straight(300, 100), 100, COUNT - 1)).toBe(COUNT - 1);
    expect(rest(straight(-900, 3000), 3000, 1)).toBe(0);
    expect(withinEnds(-1, 5)).toBeCloseTo(-0.3);
    expect(restingName({ from: 0, at: 0, finger: 0, pulls: false }, 0.5, 9, 1)).toBe(0);
  });

  it('never lets a flick run past the next name', () => {
    expect(held(0.4)).toBe(0.4);
    expect(held(3)).toBeLessThan(0.86);
    expect(held(-3)).toBeGreaterThan(-0.86);
  });
});
