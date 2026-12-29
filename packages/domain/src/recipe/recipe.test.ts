import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createRecipe, DEFAULT_SETTINGS, diffSettings, normalizeSettings, sameSettings } from './recipe';
import { describeSettings, formatSigned } from './labels';
import { recipeSchema, recipeSettingsSchema } from './schema';
import { fixedClock, fixedIds, settingsArbitrary } from '../test-support';

describe('createRecipe', () => {
  it('builds a valid recipe with defaults', () => {
    const recipe = createRecipe({ name: '  Kodachrome  ' }, fixedClock, fixedIds);
    expect(recipeSchema.parse(recipe)).toEqual(recipe);
    expect(recipe.name).toBe('Kodachrome');
    expect(recipe.settings).toEqual(DEFAULT_SETTINGS);
    expect(recipe.createdAt).toBe('2026-12-11T10:00:00.000Z');
    expect(recipe.source).toEqual({ kind: 'manual' });
  });
});

describe('schema', () => {
  it('accepts half-step tones and refuses quarter steps', () => {
    expect(recipeSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, highlight: 1.5 }).success).toBe(true);
    expect(recipeSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, highlight: 1.25 }).success).toBe(false);
    expect(recipeSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, shadow: 4.5 }).success).toBe(false);
  });

  it('requires a temperature in Kelvin mode', () => {
    const kelvinWithout = {
      ...DEFAULT_SETTINGS,
      whiteBalance: { mode: 'kelvin', shiftRed: 0, shiftBlue: 0 },
    };
    expect(recipeSettingsSchema.safeParse(kelvinWithout).success).toBe(false);
  });

  it('accepts every generated settings object', () => {
    fc.assert(fc.property(settingsArbitrary, (s) => recipeSettingsSchema.safeParse(s).success));
  });
});

describe('normalizeSettings', () => {
  it('neutralises colour fields for black-and-white films', () => {
    const s = normalizeSettings({
      ...DEFAULT_SETTINGS,
      filmSimulation: 'acrosR',
      color: 3,
      colorChrome: 'strong',
    });
    expect(s.color).toBe(0);
    expect(s.colorChrome).toBe('off');
  });

  it('neutralises monochromatic colour for colour films and Sepia', () => {
    const tint = { warmCool: 3, magentaGreen: -2 };
    expect(normalizeSettings({ ...DEFAULT_SETTINGS, monochromaticColor: tint }).monochromaticColor).toEqual({
      warmCool: 0,
      magentaGreen: 0,
    });
    expect(
      normalizeSettings({ ...DEFAULT_SETTINGS, filmSimulation: 'sepia', monochromaticColor: tint })
        .monochromaticColor,
    ).toEqual({ warmCool: 0, magentaGreen: 0 });
    expect(
      normalizeSettings({ ...DEFAULT_SETTINGS, filmSimulation: 'acros', monochromaticColor: tint })
        .monochromaticColor,
    ).toEqual(tint);
  });

  it('lets D-Range Priority decide DR and tones', () => {
    const s = normalizeSettings({
      ...DEFAULT_SETTINGS,
      dynamicRangePriority: 'strong',
      dynamicRange: 'dr400',
      highlight: 2,
      shadow: -1,
    });
    expect([s.dynamicRange, s.highlight, s.shadow]).toEqual(['auto', 0, 0]);
  });

  it('drops Kelvin outside Kelvin mode and grain size when grain is off', () => {
    const s = normalizeSettings({
      ...DEFAULT_SETTINGS,
      whiteBalance: { mode: 'daylight', kelvin: 5200, shiftRed: 1, shiftBlue: 0 },
      grain: { strength: 'off', size: 'large' },
    });
    expect(s.whiteBalance).toEqual({ mode: 'daylight', shiftRed: 1, shiftBlue: 0 });
    expect(s.grain).toEqual({ strength: 'off', size: 'small' });
  });

  it('is idempotent', () => {
    fc.assert(fc.property(settingsArbitrary, (s) => sameSettings(normalizeSettings(s), s)));
  });
});

describe('diffSettings', () => {
  it('lists exactly the changed fields', () => {
    const after = { ...DEFAULT_SETTINGS, filmSimulation: 'classicNeg' as const, shadow: 1 };
    expect(diffSettings(DEFAULT_SETTINGS, after)).toEqual([
      { path: 'filmSimulation', before: 'provia', after: 'classicNeg' },
      { path: 'shadow', before: 0, after: 1 },
    ]);
  });

  it('ignores differences that do not reach the camera', () => {
    const a = { ...DEFAULT_SETTINGS, filmSimulation: 'acros' as const, color: 0 };
    const b = { ...a, color: 4 };
    expect(diffSettings(a, b)).toEqual([]);
  });
});

describe('labels', () => {
  it('formats numbers the German way with a real minus', () => {
    expect([formatSigned(1.5), formatSigned(-2), formatSigned(0)]).toEqual(['+1,5', '−2', '0']);
  });

  it('describes only what applies', () => {
    const mono = describeSettings({ ...DEFAULT_SETTINGS, filmSimulation: 'acros' }).map((row) => row.label);
    expect(mono).toContain('Monochrom WC');
    expect(mono).not.toContain('Farbe');
    const priority = describeSettings({ ...DEFAULT_SETTINGS, dynamicRangePriority: 'auto' }).map(
      (row) => row.label,
    );
    expect(priority).toContain('D-Range-Priorität');
    expect(priority).not.toContain('Lichter');
  });
});
