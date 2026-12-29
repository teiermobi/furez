import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACCENTS } from './accent';

const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

function token(name: string): string {
  const value = new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(styles)?.[1];
  if (!value) throw new Error(`no colour ${name} in styles.css`);
  return value;
}

/** Contrast with the black ground after WCAG 2. */
function onBlack(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) / 0.05;
}

describe('colours', () => {
  it.each(['chalk', 'plain', 'dim', 'faint', 'warn'])('%s is readable on black', (name) => {
    expect(onBlack(token(name))).toBeGreaterThanOrEqual(4.5);
  });

  // The same number holds the other way round: black letters on a key filled with the accent.
  it.each(ACCENTS)('accent $name is readable on black, and black on it', ({ color }) => {
    expect(onBlack(color)).toBeGreaterThanOrEqual(4.5);
  });

  it('starts in the gold of the camera', () => {
    expect(ACCENTS[0]).toEqual({ id: 'gold', name: 'Gold', color: '#c9a86a' });
  });
});
