import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  cameraSlotName,
  decodeSlot,
  encodeSlot,
  planSlotWrite,
  planRawRestore,
  SLOT_PROPERTY,
  SLOT_WRITE_ORDER,
  verifySlot,
  type RawSlotValues,
} from './slot-codec';
import { DEFAULT_SETTINGS, sameSettings } from '../recipe/recipe';
import type { RecipeSettings } from '../recipe/schema';
import { settingsArbitrary } from '../test-support';

/** A Classic Neg. slot as an X-E5 reports it (raw values per ILFforever/zgrimz encodings). */
const CLASSIC_NEG_RAW: RawSlotValues = {
  '0xD190': 400,
  '0xD191': 0,
  '0xD192': 17,
  '0xD193': 0,
  '0xD194': 0,
  '0xD195': 2,
  '0xD196': 3,
  '0xD197': 2,
  '0xD199': 0x8007,
  '0xD19A': 0x10000 - 2,
  '0xD19B': 4,
  '0xD19C': 5200,
  '0xD19D': 0x10000 - 10,
  '0xD19E': 15,
  '0xD19F': 20,
  '0xD1A0': 0x10000 - 20,
  '0xD1A1': 0x8000,
  '0xD1A2': 0x10000 - 30,
};

const CLASSIC_NEG: RecipeSettings = {
  filmSimulation: 'classicNeg',
  grain: { strength: 'weak', size: 'small' },
  colorChrome: 'strong',
  colorChromeBlue: 'weak',
  whiteBalance: { mode: 'kelvin', kelvin: 5200, shiftRed: -2, shiftBlue: 4 },
  dynamicRange: 'dr400',
  dynamicRangePriority: 'off',
  highlight: -1,
  shadow: 1.5,
  color: 2,
  sharpness: -2,
  noiseReduction: -4,
  clarity: -3,
  monochromaticColor: { warmCool: 0, magentaGreen: 0 },
};

function rawRecord(values: Map<string, number>): Record<string, number> {
  return Object.fromEntries(values);
}

describe('decodeSlot', () => {
  it('decodes a real-world colour recipe', () => {
    const { settings, issues } = decodeSlot(CLASSIC_NEG_RAW);
    expect(issues).toEqual([]);
    expect(settings).toEqual(CLASSIC_NEG);
  });

  it('reads grain 6 and 7 as off', () => {
    expect(decodeSlot({ ...CLASSIC_NEG_RAW, '0xD195': 6 }).settings.grain.strength).toBe('off');
    expect(decodeSlot({ ...CLASSIC_NEG_RAW, '0xD195': 7 }).settings.grain.strength).toBe('off');
  });

  it('reads DR 0 and 0xFFFF as auto', () => {
    expect(decodeSlot({ ...CLASSIC_NEG_RAW, '0xD190': 0 }).settings.dynamicRange).toBe('auto');
    expect(decodeSlot({ ...CLASSIC_NEG_RAW, '0xD190': 0xffff }).settings.dynamicRange).toBe('auto');
  });

  it('marks unknown codes instead of guessing', () => {
    const { issues } = decodeSlot({ ...CLASSIC_NEG_RAW, '0xD192': 99, '0xD1A1': 0x1234, '0xD199': 0x7777 });
    expect(issues.map((issue) => issue.where).sort()).toEqual([
      'filmSimulation',
      'noiseReduction',
      'whiteBalance.mode',
    ]);
  });

  it('decodes monochrome with WC/MG', () => {
    const { settings } = decodeSlot({
      ...CLASSIC_NEG_RAW,
      '0xD192': 14,
      '0xD193': 30,
      '0xD194': 0x10000 - 20,
    });
    expect(settings.filmSimulation).toBe('acrosR');
    expect(settings.monochromaticColor).toEqual({ warmCool: 3, magentaGreen: -2 });
    expect(settings.color).toBe(0);
  });
});

describe('encodeSlot', () => {
  it('round-trips every valid recipe', () => {
    fc.assert(
      fc.property(settingsArbitrary, (settings) => {
        const decoded = decodeSlot(rawRecord(encodeSlot(settings)));
        return decoded.issues.length === 0 && sameSettings(decoded.settings, settings);
      }),
    );
  });

  it('omits what the camera would refuse', () => {
    const mono = encodeSlot({ ...CLASSIC_NEG, filmSimulation: 'acros' });
    expect(mono.has(SLOT_PROPERTY.color)).toBe(false);
    expect(mono.has(SLOT_PROPERTY.colorChrome)).toBe(false);
    expect(mono.has(SLOT_PROPERTY.monoWarmCool)).toBe(true);

    const priority = encodeSlot({ ...CLASSIC_NEG, dynamicRangePriority: 'auto' });
    expect(priority.get(SLOT_PROPERTY.dynamicRangePriority)).toBe(0x8000);
    expect(priority.has(SLOT_PROPERTY.dynamicRange)).toBe(false);
    expect(priority.has(SLOT_PROPERTY.highlight)).toBe(false);

    const auto = encodeSlot({ ...CLASSIC_NEG, whiteBalance: { mode: 'auto', shiftRed: 0, shiftBlue: 0 } });
    expect(auto.has(SLOT_PROPERTY.kelvin)).toBe(false);
  });
});

describe('planSlotWrite', () => {
  it('writes nothing when the slot already holds the recipe', () => {
    expect(planSlotWrite(CLASSIC_NEG_RAW, CLASSIC_NEG)).toEqual([]);
  });

  it('writes only what changed', () => {
    expect(planSlotWrite(CLASSIC_NEG_RAW, { ...CLASSIC_NEG, shadow: 2, clarity: 0 })).toEqual([
      { code: SLOT_PROPERTY.shadow, value: 20 },
      { code: SLOT_PROPERTY.clarity, value: 0 },
    ]);
  });

  it('writes everything, film first, when the film changes', () => {
    const plan = planSlotWrite(CLASSIC_NEG_RAW, { ...CLASSIC_NEG, filmSimulation: 'classicChrome' });
    expect(plan[0]).toEqual({ code: SLOT_PROPERTY.filmSimulation, value: 11 });
    expect(plan.length).toBe(encodeSlot(CLASSIC_NEG).size);
  });

  it('turns D-Range Priority off before writing DR and tones', () => {
    const current = { ...CLASSIC_NEG_RAW, '0xD191': 2, '0xD190': 0xffff, '0xD19D': 0, '0xD19E': 0 };
    const codes = planSlotWrite(current, CLASSIC_NEG).map((write) => write.code);
    expect(codes.indexOf(SLOT_PROPERTY.dynamicRangePriority)).toBeLessThan(
      codes.indexOf(SLOT_PROPERTY.dynamicRange),
    );
    expect(codes).toContain(SLOT_PROPERTY.highlight);
  });

  it('treats grain off read back as 6 as already off', () => {
    const current = { ...CLASSIC_NEG_RAW, '0xD195': 6 };
    expect(planSlotWrite(current, { ...CLASSIC_NEG, grain: { strength: 'off', size: 'small' } })).toEqual([]);
  });

  it('always follows the camera write order', () => {
    fc.assert(
      fc.property(settingsArbitrary, settingsArbitrary, (from, to) => {
        const plan = planSlotWrite(rawRecord(encodeSlot(from)), to).map((write) =>
          SLOT_WRITE_ORDER.indexOf(write.code),
        );
        return plan.every((position, index) => index === 0 || position > (plan[index - 1] ?? -1));
      }),
    );
  });

  it('applying the plan yields the target', () => {
    fc.assert(
      fc.property(settingsArbitrary, settingsArbitrary, (from, to) => {
        const camera: Record<string, number> = rawRecord(encodeSlot(from));
        for (const write of planSlotWrite(camera, to)) camera[write.code] = write.value;
        return verifySlot(to, camera).length === 0;
      }),
    );
  });
});

describe('verifySlot', () => {
  it('reports what the camera did not take', () => {
    const after = { ...CLASSIC_NEG_RAW, '0xD19E': 10 };
    expect(verifySlot(CLASSIC_NEG, after)).toEqual([{ path: 'shadow', before: 1.5, after: 1 }]);
  });

  it('accepts the default slot', () => {
    expect(verifySlot(DEFAULT_SETTINGS, rawRecord(encodeSlot(DEFAULT_SETTINGS)))).toEqual([]);
  });
});

describe('cameraSlotName', () => {
  it('transliterates and trims to 25 printable ASCII characters', () => {
    expect(cameraSlotName('Grüne Straße – Abend')).toBe('Gruene Strasse - Abend');
    expect(cameraSlotName('Ein sehr langer Rezeptname der nicht passt')).toHaveLength(25);
    expect(cameraSlotName('Café ☕︎')).toBe('Cafe');
  });
});

describe('planRawRestore', () => {
  const P = SLOT_PROPERTY;
  const toRaw = (settings: RecipeSettings): Record<string, number> =>
    Object.fromEntries(encodeSlot(settings));

  it('puts back only what changed while the film stays', () => {
    const original = toRaw(DEFAULT_SETTINGS);
    const current = { ...original, [P.sharpness]: 0xfff6, [P.grain]: 3 };
    expect(planRawRestore(current, original)).toEqual([
      { code: P.grain, value: original[P.grain] },
      { code: P.sharpness, value: original[P.sharpness] },
    ]);
  });

  it('writes every applicable value when the film changed, film first', () => {
    const original = toRaw({ ...DEFAULT_SETTINGS, filmSimulation: 'classicNeg' });
    const current = toRaw({ ...DEFAULT_SETTINGS, filmSimulation: 'velvia' });
    const writes = planRawRestore(current, original);
    expect(writes[0]).toEqual({ code: P.filmSimulation, value: original[P.filmSimulation] });
    expect(writes.map((write) => write.code)).toContain(P.color);
    expect(writes.map((write) => write.code)).not.toContain(P.kelvin);
    expect(writes.map((write) => write.code)).not.toContain(P.monoWarmCool);
  });

  it('leaves DR and tones alone while D-Range Priority was on', () => {
    const original = { ...toRaw(DEFAULT_SETTINGS), [P.dynamicRangePriority]: 2, [P.highlight]: 10 };
    const writes = planRawRestore({}, original).map((write) => write.code);
    expect(writes).toContain(P.dynamicRangePriority);
    expect(writes).not.toContain(P.dynamicRange);
    expect(writes).not.toContain(P.highlight);
    expect(writes).not.toContain(P.shadow);
  });

  it('writes monochromatic colour but no colour values for monochrome films, nothing of both for Sepia', () => {
    const acros = toRaw({ ...DEFAULT_SETTINGS, filmSimulation: 'acros' });
    const acrosWrites = planRawRestore({}, { ...acros, [P.color]: 20 }).map((write) => write.code);
    expect(acrosWrites).toContain(P.monoWarmCool);
    expect(acrosWrites).not.toContain(P.color);
    const sepia = toRaw({ ...DEFAULT_SETTINGS, filmSimulation: 'sepia' });
    const sepiaWrites = planRawRestore({}, { ...sepia, [P.monoWarmCool]: 10 }).map((write) => write.code);
    expect(sepiaWrites).not.toContain(P.monoWarmCool);
    expect(sepiaWrites).not.toContain(P.colorChrome);
  });

  it('keeps raw values it cannot decode and writes the Kelvin value in Kelvin mode', () => {
    const original = {
      ...toRaw({
        ...DEFAULT_SETTINGS,
        whiteBalance: { mode: 'kelvin', kelvin: 5500, shiftRed: 0, shiftBlue: 0 },
      }),
      [P.grain]: 9,
    };
    const writes = planRawRestore({}, original);
    expect(writes).toContainEqual({ code: P.grain, value: 9 });
    expect(writes).toContainEqual({ code: P.kelvin, value: 5500 });
  });
});
