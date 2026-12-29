import { describe, expect, it } from 'vitest';
import { TABLES } from '../../shared/i18n';
import { nameOf, PLACE_GROUPS, placeForKey, placeOf } from './places';

const views = PLACE_GROUPS.flatMap((group) => [...group.views]);

describe('places in the sidebar', () => {
  it.each(Object.entries(TABLES))('names every place once, with a line of its own (%s)', (_, t) => {
    const names = views.map((view) => placeOf(view, t).name);
    const lines = views.map((view) => placeOf(view, t).line);
    expect(new Set(names).size).toBe(views.length);
    expect(new Set(lines).size).toBe(views.length);
    expect(names).not.toContain(nameOf('settings', t));
  });

  it('counts the shortcuts down the sidebar', () => {
    expect(views.map((_, index) => placeForKey(String(index + 1)))).toEqual(views);
    expect(placeForKey(',')).toBe('settings');
    expect(placeForKey(String(views.length + 1))).toBeUndefined();
    expect(placeForKey('0')).toBeUndefined();
    expect(placeForKey('x')).toBeUndefined();
  });

  it('keeps Bluetooth where recipes are transferred', () => {
    expect(placeOf('bluetooth', TABLES.en)).toBe(placeOf('camera', TABLES.en));
  });
});
