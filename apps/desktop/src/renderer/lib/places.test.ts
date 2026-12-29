import { describe, expect, it } from 'vitest';
import { nameOf, PLACE_GROUPS, placeForKey, placeOf } from './places';

const names = PLACE_GROUPS.flatMap((group) => group.places.map((place) => place.name));

describe('places in the sidebar', () => {
  it('names every place once, with a line of its own', () => {
    const lines = PLACE_GROUPS.flatMap((group) => group.places.map((place) => place.line));
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(lines).size).toBe(lines.length);
    expect(names).not.toContain(nameOf('settings'));
  });

  it('counts the shortcuts down the sidebar', () => {
    const reached = names.map((_, index) => nameOf(placeForKey(String(index + 1)) ?? 'settings'));
    expect(reached).toEqual(names);
    expect(placeForKey(',')).toBe('settings');
    expect(placeForKey(String(names.length + 1))).toBeUndefined();
    expect(placeForKey('0')).toBeUndefined();
    expect(placeForKey('x')).toBeUndefined();
  });

  it('keeps Bluetooth where recipes are transferred', () => {
    expect(placeOf('bluetooth').view).toBe('camera');
  });
});
