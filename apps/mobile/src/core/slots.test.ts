import { createRecipe, DEFAULT_SETTINGS, type Recipe } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { placeOf } from './slots';

const recipe = createRecipe(
  { name: 'Porto Morning', settings: DEFAULT_SETTINGS },
  { now: () => new Date(0) },
  { uuid: () => '00000000-0000-4000-8000-000000000001' },
);
const sent = { FS1: { recipe: recipe.id, name: 'Porto Morning', settings: DEFAULT_SETTINGS } };
const onCamera = { FS1: 'Porto Morning', FS2: 'Night Market' };
const brighter: Recipe = { ...recipe, settings: { ...DEFAULT_SETTINGS, highlight: 2 } };

describe('where a recipe lies on the camera', () => {
  it('goes by the name when the camera was filled elsewhere', () => {
    expect(placeOf(recipe, { onCamera, sent: {} })).toEqual({ slot: 'FS1', changed: false });
    expect(placeOf({ ...recipe, name: 'Other' }, { onCamera, sent: {} })).toBeUndefined();
  });

  it('knows when a value or the name is another one since', () => {
    expect(placeOf(recipe, { onCamera, sent })).toEqual({ slot: 'FS1', changed: false });
    expect(placeOf(brighter, { onCamera, sent })).toEqual({ slot: 'FS1', changed: true });
    expect(placeOf({ ...recipe, name: 'Porto Evening' }, { onCamera, sent })).toEqual({
      slot: 'FS1',
      changed: true,
    });
  });

  it('does not take a copy with the same name for the one that was sent', () => {
    expect(placeOf({ ...recipe, id: 'another-one' }, { onCamera, sent })).toBeUndefined();
  });

  it('forgets what was sent once the camera holds something else', () => {
    expect(placeOf(brighter, { onCamera: { FS1: 'Night Market' }, sent })).toBeUndefined();
  });
});
