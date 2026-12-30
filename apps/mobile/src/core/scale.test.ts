import { describe, expect, it } from 'vitest';
import { shareOf, stepFrom, stepsOf, valueUnder, type Range } from './scale';

const TONE: Range = { min: -2, max: 4, step: 0.5 };
const KELVIN: Range = { min: 2500, max: 10000, step: 100 };
const FINE: Range = { ...KELVIN, step: 50 };

describe('a finger on a scale', () => {
  it('finds the nearest stop', () => {
    // 13 stops on 300 points: 25 points from one to the next.
    expect([0, 12, 13, 100, 175, 300].map((x) => valueUnder(TONE, x, 300))).toEqual([
      -2, -2, -1.5, 0, 1.5, 4,
    ]);
  });

  it('stops at both ends', () => {
    expect([valueUnder(TONE, -80, 300), valueUnder(TONE, 900, 300)]).toEqual([-2, 4]);
    expect(valueUnder(TONE, 100, 0)).toBe(-2);
  });

  it('goes through the temperatures in hundreds', () => {
    expect(stepsOf(KELVIN)).toBe(75);
    expect([0, 150, 152, 300].map((x) => valueUnder(KELVIN, x, 300))).toEqual([2500, 6300, 6300, 10000]);
  });
});

describe('a value on a scale', () => {
  it('stands where it belongs, also between two stops', () => {
    expect([-2, 1, 4].map((value) => shareOf(TONE, value))).toEqual([0, 0.5, 1]);
    expect(shareOf(KELVIN, 5270)).toBeCloseTo(2770 / 7500);
    expect(shareOf(KELVIN, 99999)).toBe(1);
  });

  it('goes one step on, and not beyond the ends', () => {
    expect([
      stepFrom(TONE, 0, 1),
      stepFrom(TONE, 0.5, -1),
      stepFrom(TONE, 4, 1),
      stepFrom(TONE, -2, -1),
    ]).toEqual([0.5, 0, 4, -2]);
    expect([stepFrom(FINE, 5500, 1), stepFrom(FINE, 5270, 1), stepFrom(FINE, 5270, -1)]).toEqual([
      5550, 5300, 5250,
    ]);
  });
});
