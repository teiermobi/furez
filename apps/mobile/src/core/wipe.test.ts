import { describe, expect, it } from 'vitest';
import { leansTo, passage, restingPlace, roomFor, settled, stepsOf, under, wayTo, type Way } from './wipe';

const COUNT = 12;
/** What is seen: how much of which recipe. */
const seen = (position: number, way: Way, count = COUNT): Map<number, number> => {
  const { left, right, part } = passage(position, way, count);
  const shares = new Map([[left, 1 - part]]);
  shares.set(right, (shares.get(right) ?? 0) + part);
  return new Map([...shares].filter(([, share]) => share > 0));
};

describe('the way across the photo', () => {
  it('shows one recipe at rest, and two with an edge between them on the way', () => {
    expect(passage(3, null, COUNT)).toEqual({ left: 3, right: 4, part: 0 });
    const half = passage(3.25, null, COUNT);
    expect([half.left, half.right]).toEqual([3, 4]);
    expect(half.part).toBeCloseTo(0.25);
  });

  it('shows nothing beyond the ends', () => {
    expect(seen(-0.2, null)).toEqual(new Map([[0, 1]]));
    expect(seen(COUNT - 1 + 0.3, null)).toEqual(new Map([[COUNT - 1, 1]]));
    expect(seen(0, null, 1)).toEqual(new Map([[0, 1]]));
    expect(seen(0.4, null, 0)).toEqual(new Map([[0, 1]]));
  });

  it('goes to a neighbour the way a finger does', () => {
    expect(wayTo(4, 3, null, COUNT)).toEqual({ way: null, position: 3, aim: 4 });
    expect(wayTo(2, 3, null, COUNT)).toEqual({ way: null, position: 3, aim: 2 });
  });

  it('goes to one far away in a single wipe, and passes none in between', () => {
    for (const to of [0, 1, 9, 11]) {
      const { way, position, aim } = wayTo(to, 5, null, COUNT);
      expect(seen(position, way)).toEqual(new Map([[5, 1]]));
      expect(seen(aim, way)).toEqual(new Map([[to, 1]]));
      expect(Math.abs(aim - position)).toBe(1);
      for (let part = 0.1; part < 1; part += 0.1)
        for (const index of seen(position + (aim - position) * part, way).keys())
          expect([5, to]).toContain(index);
      // To the right lies what comes later.
      expect(Math.sign(aim - position)).toBe(Math.sign(to - 5));
    }
  });

  it('never jumps when it is sent elsewhere on its way', () => {
    for (const first of [6, 2, 10])
      for (const then of [0, 3, 5, 8, 11])
        for (const part of [0.1, 0.45, 0.55, 0.9]) {
          const one = wayTo(first, 5, null, COUNT);
          const at = one.position + (one.aim - one.position) * part;
          const two = wayTo(then, at, one.way, COUNT);
          const [before, after] = [seen(at, one.way), seen(two.position, two.way)];
          expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
          for (const [index, share] of before) expect(after.get(index)).toBeCloseTo(share);
          expect(seen(two.aim, two.way)).toEqual(new Map([[then, 1]]));
          expect(Math.abs(two.aim - two.position)).toBeLessThanOrEqual(2);
        }
  });

  it('gives a finger that catches it a neighbour on both sides', () => {
    for (const to of [0, 1, 9, 11]) {
      const going = wayTo(to, 5, null, COUNT);
      const at = going.position + (going.aim - going.position) * 0.6;
      const caught = roomFor(at, going.aim, going.way, COUNT);
      const [before, after] = [seen(at, going.way), seen(caught.position, caught.way)];
      for (const [index, share] of before) expect(after.get(index)).toBeCloseTo(share);
      expect(seen(caught.aim, caught.way)).toEqual(new Map([[to, 1]]));
      const last = (caught.way?.length ?? COUNT) - 1;
      expect(caught.aim > 0 || to === 0).toBe(true);
      expect(caught.aim < last || to === COUNT - 1).toBe(true);
    }
    expect(roomFor(3.2, 4, null, COUNT)).toEqual({ way: null, position: 3.2, aim: 4 });
  });

  it('counts the recipes as usual once it has arrived', () => {
    const { way, aim } = wayTo(9, 2, null, COUNT);
    expect(settled(aim, way)).toBe(9);
    expect(settled(4, null)).toBe(4);
  });
});

describe('a finger on the photo', () => {
  const WIDTH = 365;
  /** `way` counts in points, to the right. */
  const rest = (way: number, lasted: number, from = 5, speed = way / (lasted / 1000)): number =>
    restingPlace(from, { steps: stepsOf(-way, WIDTH), lasted, perSecond: stepsOf(-speed, WIDTH) }, COUNT - 1);

  it('takes the edge along, over the whole photo and no further than one recipe', () => {
    expect(under(5, 5, 0.4, COUNT - 1)).toBeCloseTo(5.4);
    expect(under(5, 5, 2.5, COUNT - 1)).toBe(6);
    expect(under(5, 5, -2.5, COUNT - 1)).toBe(4);
    // Caught on the way to 5.
    expect(under(5, 4.3, 0.2, COUNT - 1)).toBeCloseTo(4.5);
    expect(under(5, 4.3, 3, COUNT - 1)).toBe(6);
  });

  it('gives way a little at both ends', () => {
    expect(under(0, 0, -0.5, COUNT - 1)).toBeCloseTo(-0.15);
    expect(under(COUNT - 1, COUNT - 1, 1, COUNT - 1)).toBeCloseTo(COUNT - 1 + 0.3);
  });

  it('goes one recipe on for every flick, however hard and short it is', () => {
    for (const way of [14, 40, 120, 300, 360])
      for (const lasted of [30, 60, 120, 200]) {
        expect(rest(way, lasted), `${String(way)} in ${String(lasted)}`).toBe(4);
        expect(rest(-way, lasted)).toBe(6);
      }
  });

  it('goes on when it was pulled far enough, and back when it was not', () => {
    expect(rest(-120, 2000, 5, 0)).toBe(6);
    expect(rest(-60, 2000, 5, 0)).toBe(5);
    expect(rest(3, 20)).toBe(5);
  });

  it('says on the way where it would go, so that a finger can feel it', () => {
    expect([0.1, 0.3, 0.9, -0.3].map((steps) => leansTo(5, steps, COUNT - 1))).toEqual([5, 6, 6, 4]);
    expect([leansTo(0, -0.6, 3), leansTo(3, 0.6, 3)]).toEqual([0, 3]);
  });

  it('stays when the finger thinks better of it', () => {
    expect(rest(-150, 600, 5, 400)).toBe(5);
  });

  it('stops at both ends', () => {
    expect(rest(200, 100, 0)).toBe(0);
    expect(rest(-200, 100, COUNT - 1)).toBe(COUNT - 1);
  });
});
