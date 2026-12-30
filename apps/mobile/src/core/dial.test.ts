import { describe, expect, it } from 'vitest';
import { follow, held, restingName, speedAtEnd, upright, withinEnds, type Grip } from './dial';

const SPACING = 96;
const COUNT = 30;

/** A finger as the page sees it: `path` says how far it has gone (points, up is on) after so many ms. */
function rest(path: (ms: number) => number, lasts: number, from = 10): number {
  let grip: Grip = { from, at: from, finger: 0, pulls: false };
  let [at, finger, last, namesPerSecond] = [from, 0, 0, 0];
  for (let ms = 8; ms <= lasts; ms += 8) {
    finger = path(ms) / SPACING;
    namesPerSecond = ((finger - last) / 8) * 1000;
    last = finger;
    ({ grip, at } = follow(grip, at, { finger, lasted: ms, namesPerSecond }, COUNT));
  }
  return restingName(grip, at, { finger, lasted: lasts, namesPerSecond }, COUNT);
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
    expect(
      restingName(
        { from: 0, at: 0, finger: 0, pulls: false },
        0.5,
        { finger: 1, lasted: 90, namesPerSecond: 9 },
        1,
      ),
    ).toBe(0);
  });

  it('counts a flick that is over with its first report', () => {
    // Recognised after 200 points, and the finger has left already: the dial has not moved yet.
    for (const finger of [200 / SPACING, -200 / SPACING]) {
      const grip: Grip = { from: 10, at: 10, finger, pulls: false };
      expect(restingName(grip, 10, { finger, lasted: 60, namesPerSecond: 0 }, COUNT)).toBe(
        10 + Math.sign(finger),
      );
    }
  });

  it('counts a flick whose end is told late and without a speed', () => {
    for (const way of [400 / SPACING, -400 / SPACING]) {
      const heard: Grip = { from: 10, at: 10, finger: way, pulls: false };
      const end = { finger: way, lasted: 340, namesPerSecond: 0 };
      expect(restingName(heard, 10, end, COUNT)).toBe(10 + Math.sign(way));
      // The same with one more report before the end: too late and too slow for a flick, but far away.
      const { grip, at } = follow(heard, 10, end, COUNT);
      expect(restingName(grip, at, end, COUNT)).toBe(10 + Math.sign(way));
    }
  });

  it('stays when a finger has moved a little, rested and left', () => {
    const grip: Grip = { from: 10, at: 10, finger: 0.1, pulls: false };
    expect(restingName(grip, 10.1, { finger: 0.2, lasted: 900, namesPerSecond: 0 }, COUNT)).toBe(10);
  });

  it('counts the next flick also while the dial is still on its way', () => {
    // On its way from 4 to 5 when the finger comes down again.
    const grip: Grip = { from: 5, at: 4.2, finger: 0.3, pulls: false };
    const finger = { finger: 0.8, lasted: 60, namesPerSecond: 12 };
    const { at } = follow(grip, 4.2, finger, COUNT);
    expect(at).toBeLessThan(5);
    expect(restingName(grip, at, finger, COUNT)).toBe(6);
    expect(restingName(grip, 4.2, { finger: -0.8, lasted: 60, namesPerSecond: -12 }, COUNT)).toBe(4);
  });

  it('takes a slanted flick for one that goes up or down, and leaves the rest to the photo', () => {
    expect(upright(0, -9)).toBe(true);
    expect(upright(40, -120)).toBe(true);
    expect(upright(-50, 50)).toBe(true);
    expect(upright(60, 20)).toBe(false);
    expect(upright(-9, 0)).toBe(false);
  });

  it('knows how fast a finger was that was only seen once', () => {
    expect(speedAtEnd(200, 200, 40, 0)).toBe(5000);
    expect(speedAtEnd(-200, -10, 40, -7000)).toBe(-7000);
    // Whoever moves back at the end, or takes their time, is as fast as the system says.
    expect(speedAtEnd(80, 9, 200, -300)).toBe(-300);
    expect(speedAtEnd(200, 9, 400, 0)).toBe(0);
    expect(speedAtEnd(200, 200, 900, 0)).toBe(0);
    // Heard of late, and its end was told late.
    expect(speedAtEnd(200, 200, 400, 0)).toBe(800);
  });

  it('never lets a flick run past the next name', () => {
    expect(held(0.4)).toBe(0.4);
    expect(held(3)).toBeLessThan(0.86);
    expect(held(-3)).toBeGreaterThan(-0.86);
  });
});
