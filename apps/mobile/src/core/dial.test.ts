import { describe, expect, it } from 'vitest';
import { speedAtEnd, upright } from './dial';

describe('a finger', () => {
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
});
