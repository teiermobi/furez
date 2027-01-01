import { DEFAULT_SETTINGS, normalizeSettings } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { signatureOf } from './signature';

const of = (change: object): string[] => signatureOf(normalizeSettings({ ...DEFAULT_SETTINGS, ...change }));

describe('the colours of a recipe', () => {
  it('are six, and every one can be drawn', () => {
    for (const filmSimulation of ['provia', 'classicChrome', 'acros'] as const)
      for (const colour of of({ filmSimulation })) {
        const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(colour)?.slice(1).map(Number);
        expect(parts, colour).toHaveLength(3);
        expect(Math.max(...(parts ?? [256]))).toBeLessThanOrEqual(255);
      }
    expect(of({})).toHaveLength(6);
  });
  it('change with the film, and with every other value that does something to a colour', () => {
    expect(of({ filmSimulation: 'velvia' })).not.toEqual(of({}));
    expect(of({ color: -4 })).not.toEqual(of({}));
  });
});
