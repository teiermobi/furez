import { describe, expect, it } from 'vitest';
import { factsFrom, rotationOf } from './shot-facts';

describe('factsFrom', () => {
  it('formats what exiftool reports', () => {
    expect(
      factsFrom({
        ExposureTime: '1/250',
        FNumber: 2.8,
        ISO: 400,
        FocalLength: '23.0 mm',
        LensModel: 'XF23mmF2 R WR',
        Model: 'X-E5',
        ExposureCompensation: -0.33,
      }),
    ).toEqual({
      exposure: '1/250 s',
      aperture: 'f/2,8',
      iso: 'ISO 400',
      focal: '23 mm',
      lens: 'XF23mmF2 R WR',
      camera: 'X-E5',
      compensation: '−⅓ EV',
    });
  });

  it('leaves out what a manual lens does not tell', () => {
    const facts = factsFrom({ ExposureTime: 0.5, ISO: 125, Model: 'X-E5', ExposureCompensation: 0 });
    expect(facts).toEqual({ exposure: '1/2 s', iso: 'ISO 125', camera: 'X-E5' });
  });

  it('writes long exposures and whole stops', () => {
    expect(factsFrom({ ExposureTime: 2, ExposureCompensation: 1.67 })).toEqual({
      exposure: '2 s',
      compensation: '+1⅔ EV',
    });
  });
});

describe('rotationOf', () => {
  it('turns portrait frames upright', () => {
    expect(rotationOf(6)).toBe(90);
    expect(rotationOf(8)).toBe(270);
    expect(rotationOf(3)).toBe(180);
    expect(rotationOf(1)).toBe(0);
    expect(rotationOf(undefined)).toBe(0);
  });
});
