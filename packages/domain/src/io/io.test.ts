import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { formatRecipeText, parseNumber, parseRecipeText } from './text';
import { fromOfrDocument, ofrHash, toOfrDocument, toOfrSettings } from './ofr';
import { fromFujirecipe, toFujirecipe } from './fujirecipe';
import { recipeFromExif } from './exif';
import { createRecipe, DEFAULT_SETTINGS, sameSettings } from '../recipe/recipe';
import { fixedClock, fixedIds, settingsArbitrary } from '../test-support';
import { err, ok } from '../result';

const POSTED = `Golden Hour Negative

Film Simulation: Classic Negative
Dynamic Range: DR400
Grain Effect: Strong, Large
Color Chrome Effect: Strong
Color Chrome FX Blue: Weak
White Balance: 5300K, +2 Red & -5 Blue
Highlight: -1.5
Shadow: +1
Color: +3
Sharpness: -2
High ISO NR: -4
Clarity: -3
ISO: Auto, up to ISO 6400
Exposure Compensation: +1/3 to +2/3 (typically)`;

describe('text', () => {
  it('parses a posted recipe completely', () => {
    const parsed = parseRecipeText(POSTED);
    expect(parsed.issues).toEqual([]);
    expect(parsed.name).toBe('Golden Hour Negative');
    expect(parsed.settings).toEqual({
      filmSimulation: 'classicNeg',
      grain: { strength: 'strong', size: 'large' },
      colorChrome: 'strong',
      colorChromeBlue: 'weak',
      whiteBalance: { mode: 'kelvin', kelvin: 5300, shiftRed: 2, shiftBlue: -5 },
      dynamicRange: 'dr400',
      dynamicRangePriority: 'off',
      highlight: -1.5,
      shadow: 1,
      color: 3,
      sharpness: -2,
      noiseReduction: -4,
      clarity: -3,
      monochromaticColor: { warmCool: 0, magentaGreen: 0 },
    });
    expect(parsed.advice).toEqual({
      iso: 'Auto, up to ISO 6400',
      exposureCompensation: '+1/3 to +2/3 (typically)',
    });
  });

  it('understands German keys and compact shifts', () => {
    const parsed = parseRecipeText(
      'Filmsimulation: Acros + R\nTönung: WC +3 MG -1\nWeißabgleich: Auto R+2 B-4\nLichter: +0,5',
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.settings.filmSimulation).toBe('acrosR');
    expect(parsed.settings.monochromaticColor).toEqual({ warmCool: 3, magentaGreen: -1 });
    expect(parsed.settings.whiteBalance).toEqual({ mode: 'auto', shiftRed: 2, shiftBlue: -4 });
    expect(parsed.settings.highlight).toBe(0.5);
  });

  it('marks values it cannot read, with the line', () => {
    const parsed = parseRecipeText('Film Simulation: Kodachrome\nHighlight: +7\nFavourite Snack: Brezel');
    expect(parsed.issues.map((issue) => issue.where)).toEqual(['Zeile 1', 'Zeile 2', 'Zeile 3']);
  });

  it('round-trips its own output', () => {
    fc.assert(
      fc.property(settingsArbitrary, (settings) => {
        const parsed = parseRecipeText(formatRecipeText('Test', settings));
        return parsed.issues.length === 0 && sameSettings(parsed.settings, settings);
      }),
    );
  });

  it('parses numbers leniently', () => {
    expect([
      parseNumber('+1.5'),
      parseNumber('−2'),
      parseNumber('+1,5 (medium)'),
      parseNumber('Normal'),
    ]).toEqual([1.5, -2, 1.5, 0]);
    expect(parseNumber('viel')).toBeUndefined();
  });
});

describe('OFR', () => {
  it('omits what does not apply', () => {
    const mono = toOfrSettings({ ...DEFAULT_SETTINGS, filmSimulation: 'acros' });
    expect(mono).not.toHaveProperty('color');
    expect(mono).not.toHaveProperty('color_chrome_effect');
    expect(mono.film_simulation).toBe('Acros STD');
    expect(mono).toHaveProperty('monochromatic_color_warm_cool', 0);

    const priority = toOfrSettings({ ...DEFAULT_SETTINGS, dynamicRangePriority: 'weak' });
    expect(priority).not.toHaveProperty('dynamic_range');
    expect(priority).not.toHaveProperty('highlight');
    expect(toOfrSettings(DEFAULT_SETTINGS)).not.toHaveProperty('grain_size');
  });

  it('round-trips with a valid hash', async () => {
    await fc.assert(
      fc.asyncProperty(settingsArbitrary, async (settings) => {
        const document = await toOfrDocument(settings, {
          name: 'Grüner Test',
          sourceUrl: 'https://example.org/r',
        });
        const parsed = await fromOfrDocument(JSON.parse(JSON.stringify(document)));
        return 'settings' in parsed && parsed.issues.length === 0 && sameSettings(parsed.settings, settings);
      }),
      { numRuns: 40 },
    );
  });

  it('hashes independent of key order and envelope', async () => {
    const a = await ofrHash({ sharpness: 1, clarity: 2 }, ['X-Trans V']);
    const b = await ofrHash({ clarity: 2, sharpness: 1 }, ['X-Trans V']);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('flags a hash that does not match, rejects unknown versions', async () => {
    const document = await toOfrDocument(DEFAULT_SETTINGS);
    const tampered = await fromOfrDocument({ ...document, sharpness: 4 });
    expect('issues' in tampered && tampered.issues[0]?.where).toBe('hash');
    expect(await fromOfrDocument({ ...document, v: 2 })).toHaveProperty('error');
    expect(await fromOfrDocument([])).toHaveProperty('error');
  });

  it('keeps ASCII names within 25 characters', async () => {
    const document = await toOfrDocument(DEFAULT_SETTINGS, { name: 'Ä very long name that will be trimmed' });
    expect(document.name).toBe(' very long name that will');
  });
});

describe('.fujirecipe', () => {
  it('round-trips recipes without photos', () => {
    const recipe = {
      ...createRecipe({ name: 'Kodachrome' }, fixedClock, fixedIds),
      photos: [{ file: 'a.jpg' }],
    };
    const parsed = fromFujirecipe(toFujirecipe([recipe], fixedClock.now()));
    const { photos, ...withoutPhotos } = recipe;
    expect(photos).toHaveLength(1);
    expect('recipes' in parsed && parsed.recipes).toEqual([withoutPhotos]);
  });

  it('keeps the valid recipes and names the broken ones', () => {
    const good = createRecipe({ name: 'Gut' }, fixedClock, fixedIds);
    const json = JSON.stringify({
      format: 'fuji-recipe-studio',
      version: 1,
      exportedAt: fixedClock.now().toISOString(),
      recipes: [good, { ...good, name: 'Kaputt', settings: { ...good.settings, sharpness: 9 } }],
    });
    const parsed = fromFujirecipe(json);
    expect('recipes' in parsed && parsed.recipes.length).toBe(1);
    expect('issues' in parsed && parsed.issues[0]?.where).toContain('„Kaputt“');
  });

  it('rejects foreign files', () => {
    expect(fromFujirecipe('{nope')).toHaveProperty('error');
    expect(fromFujirecipe('{"format":"other"}')).toHaveProperty('error');
  });
});

describe('EXIF', () => {
  const classicNeg = {
    Make: 'FUJIFILM',
    Model: 'X-E5',
    FilmMode: 'Classic Negative',
    Saturation: '+2 (high)',
    GrainEffectRoughness: 'Weak',
    GrainEffectSize: 'Small',
    ColorChromeEffect: 'Strong',
    ColorChromeFXBlue: 'Off',
    WhiteBalance: 'Kelvin',
    ColorTemperature: 5200,
    WhiteBalanceFineTune: 'Red +40, Blue -80',
    DynamicRangeSetting: 'Manual',
    DevelopmentDynamicRange: 400,
    DRangePriority: 'Off',
    HighlightTone: '-1 (medium soft)',
    ShadowTone: '+1.5',
    Sharpness: 'Soft',
    NoiseReduction: '-4 (weakest)',
    Clarity: -2,
    ISO: 800,
    LensModel: 'XF23mmF2.8 R WR',
  };

  it('reads the recipe a photo was taken with', () => {
    const recipe = recipeFromExif(classicNeg);
    expect(recipe?.issues).toEqual([]);
    expect(recipe?.settings).toEqual({
      filmSimulation: 'classicNeg',
      grain: { strength: 'weak', size: 'small' },
      colorChrome: 'strong',
      colorChromeBlue: 'off',
      whiteBalance: { mode: 'kelvin', kelvin: 5200, shiftRed: 2, shiftBlue: -4 },
      dynamicRange: 'dr400',
      dynamicRangePriority: 'off',
      highlight: -1,
      shadow: 1.5,
      color: 2,
      sharpness: -2,
      noiseReduction: -4,
      clarity: -2,
      monochromaticColor: { warmCool: 0, magentaGreen: 0 },
    });
    expect(recipe?.advice).toEqual({ iso: 'ISO 800', lens: 'XF23mmF2.8 R WR' });
    expect(recipe?.camera).toBe('X-E5');
  });

  it('reads monochrome from the Saturation tag', () => {
    const recipe = recipeFromExif({
      ...classicNeg,
      Saturation: 'Acros Red Filter',
      BWAdjustment: 3,
      BWMagentaGreen: -1,
    });
    expect(recipe?.settings.filmSimulation).toBe('acrosR');
    expect(recipe?.settings.monochromaticColor).toEqual({ warmCool: 3, magentaGreen: -1 });
  });

  it('reads D-Range Priority', () => {
    const recipe = recipeFromExif({ ...classicNeg, DRangePriority: 'Fixed', DRangePriorityFixed: 'Weak' });
    expect(recipe?.settings.dynamicRangePriority).toBe('weak');
  });

  it('ignores photos without a Fujifilm recipe', () => {
    expect(recipeFromExif({ Make: 'Canon', Model: 'EOS R5' })).toBeUndefined();
    expect(recipeFromExif({ Make: 'FUJIFILM', FilmMode: 'Provia' })).toBeUndefined();
    expect(
      recipeFromExif({ Make: 'FUJIFILM', FilmMode: 'Unbekannt', GrainEffectRoughness: 'Off' }),
    ).toBeUndefined();
  });

  it.each([
    ['Auto (white priority)', 'autoWhitePriority'],
    ['Auto (ambiance priority)', 'autoAmbiencePriority'],
    ['Daylight Fluorescent', 'fluorescent1'],
    ['Day White Fluorescent', 'fluorescent2'],
    ['White Fluorescent', 'fluorescent3'],
    ['Daylight', 'daylight'],
    ['Cloudy', 'shade'],
    ['Incandescent', 'incandescent'],
    ['Underwater', 'underwater'],
    ['Custom 2', 'custom2'],
    ['Custom 3', 'custom3'],
    ['Custom', 'custom1'],
    ['Auto', 'auto'],
  ])('maps white balance %s', (exifValue, mode) => {
    const recipe = recipeFromExif({
      ...classicNeg,
      WhiteBalance: exifValue,
      WhiteBalanceFineTune: undefined,
    });
    expect(recipe?.settings.whiteBalance).toEqual({ mode, shiftRed: 0, shiftBlue: 0 });
  });

  it('reports values it cannot read instead of guessing', () => {
    const recipe = recipeFromExif({
      ...classicNeg,
      ColorTemperature: 'n/a',
      ColorChromeEffect: 'Medium',
      DRangePriority: 'Auto',
      DynamicRangeSetting: 'Auto',
      Sharpness: 1,
      ExposureCompensation: '+2/3',
      DateTimeOriginal: '2026:11:30 10:12:00',
    });
    expect(recipe?.issues.map((issue) => issue.where)).toEqual(['ColorChromeEffect', 'ColorTemperature']);
    expect(recipe?.settings.dynamicRangePriority).toBe('auto');
    expect(recipe?.settings.dynamicRange).toBe('auto');
    expect(recipe?.advice.exposureCompensation).toBe('+2/3');
    expect(recipe?.takenAt).toBe('2026:11:30 10:12:00');
  });

  it('reads DR200 and strong D-Range Priority, numeric sharpness', () => {
    const recipe = recipeFromExif({
      ...classicNeg,
      DevelopmentDynamicRange: 200,
      DRangePriority: 'Fixed',
      DRangePriorityFixed: 'Strong',
      Sharpness: '+2',
      GrainEffectSize: 'Large',
      GrainEffectRoughness: 'Strong',
    });
    expect(recipe?.settings.dynamicRangePriority).toBe('strong');
    expect(recipe?.settings.grain).toEqual({ strength: 'strong', size: 'large' });
    expect(recipe?.settings.sharpness).toBe(2);
  });
});

describe('result', () => {
  it('wraps values and errors', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err('x')).toEqual({ ok: false, error: 'x' });
  });
});
