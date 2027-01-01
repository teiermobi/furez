import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import bankJson from '../../maps/bank-map.x-e5.json';
import fsJson from '../../maps/fs-map.x-e5.json';
import { DEFAULT_SETTINGS, normalizeSettings } from '../recipe/recipe';
import type { RecipeSettings } from '../recipe/schema';
import { settingsArbitrary, syntheticSettingsFile } from '../test-support';
import {
  everyPlace,
  isBankOffset,
  mappedPlaces,
  parseBankMap,
  patchBankSlot,
  provenPlaces,
  readBankSlots,
  sameUnproven,
  type BankSample,
} from './bank-codec';
import { parseFsMap } from './fs-codec';
import { checksumRest, differingOffsets } from './settings-file';
import { encodeSlot } from './slot-codec';

const map = parseBankMap(bankJson);
const fsMap = parseFsMap(fsJson);
const all = everyPlace(map);
/** The map as it was before the emulator: most places only likely. What happens to those must keep working. */
const unsure = parseBankMap({
  ...bankJson,
  shift: {
    ...bankJson.shift,
    modes: Object.fromEntries(
      Object.entries(bankJson.shift.modes).map(([mode, { entry }]) => [
        mode,
        { entry, evidence: mode === 'auto' ? 'here' : 'unverified' },
      ]),
    ),
  },
  fields: bankJson.fields.map((field) => ({
    ...field,
    evidence: field.evidence === 'here' ? 'here' : 'unverified',
  })),
});
const excluded = fsMap.checksum.excluded;

const settings = (change: Partial<RecipeSettings> = {}): RecipeSettings =>
  normalizeSettings({ ...DEFAULT_SETTINGS, ...change });

/** A made-up file whose slots hold `recipes`, and what a camera with them would say over USB. */
function sample(recipes: readonly { name: string; settings: RecipeSettings }[]): BankSample {
  let file = syntheticSettingsFile();
  const slots = recipes.map((recipe, index) => {
    file = patchBankSlot(map, file, index, recipe.settings, { name: recipe.name, proven: all }).file;
    return { index: index + 1, name: recipe.name, values: Object.fromEntries(encodeSlot(recipe.settings)) };
  });
  return { file, slots };
}

describe('C1-C7 in the settings file', () => {
  it('reads back what was written, in the right slot only, and moves the checksum along', () => {
    fc.assert(
      fc.property(settingsArbitrary, fc.integer({ min: 0, max: 6 }), (wanted, index) => {
        const before = syntheticSettingsFile();
        before[map.filled + index] = 1;
        const patch = patchBankSlot(map, before, index, wanted, { name: 'Probe', proven: mappedPlaces(map) });
        expect(patch.blocked).toEqual([]);
        const slot = readBankSlots(map, patch.file, all)[index]!;
        expect(slot.settings).toEqual(wanted);
        expect(slot.name).toBe('Probe');
        expect(slot.uncertain).toEqual([]);
        expect(slot.empty).toBe(false);
        const start = map.base + map.step * index;
        for (const offset of differingOffsets(before, patch.file).filter((at) => at < 0x120 || at > 0x123)) {
          expect(offset).toBeGreaterThanOrEqual(start + map.record[0]);
          expect(offset).toBeLessThanOrEqual(start + map.record[1]);
          expect(isBankOffset(map, offset)).toBe(true);
        }
        expect(checksumRest(patch.file, excluded)).toBe(checksumRest(before, excluded));
      }),
      { numRuns: 60 },
    );
    expect(isBankOffset(map, 34_800)).toBe(false);
  });

  it('writes nothing it is not sure of, and says what is in the way', () => {
    const { file } = sample([{ name: 'A', settings: settings() }]);
    const proven = mappedPlaces(unsure);
    const fine = patchBankSlot(map, file, 0, settings({ filmSimulation: 'astia', noiseReduction: -4 }), {
      name: 'B',
      proven,
      current: settings(),
    });
    expect(fine.blocked).toEqual([]);
    expect(readBankSlots(map, fine.file, all)[0]?.settings).toMatchObject({
      filmSimulation: 'astia',
      noiseReduction: -4,
    });
    const refused = patchBankSlot(map, file, 0, settings({ clarity: 3, sharpness: 1 }), {
      name: 'B',
      proven,
      current: settings(),
    });
    expect(refused.blocked.sort()).toEqual(['clarity', 'sharpness']);
    // Without knowing what the slot holds, everything unproven is in the way.
    expect(patchBankSlot(map, file, 0, settings(), { name: 'B', proven }).blocked).toContain('shadow');
  });

  it('refuses values and modes the map has no code for', () => {
    const { file } = sample([{ name: 'A', settings: settings() }]);
    const options = { name: 'A', proven: all, current: settings() };
    const { auto } = bankJson.shift.modes;
    const poorer = parseBankMap({
      ...bankJson,
      shift: { ...bankJson.shift, modes: { auto } },
      fields: bankJson.fields.map((field) =>
        field.key === 'whiteBalance'
          ? { ...field, decode: { labels: { 0: 'auto' } } }
          : field.key === 'dynamicRangePriority'
            ? { ...field, decode: { labels: { 4: 'off' } } }
            : field,
      ),
    });
    const white = settings({ whiteBalance: { mode: 'autoWhitePriority', shiftRed: 1, shiftBlue: 0 } });
    expect(patchBankSlot(poorer, file, 0, white, options).blocked).toEqual([
      'whiteBalance.mode',
      'whiteBalance.shiftRed',
      'whiteBalance.shiftBlue',
    ]);
    const weak = settings({ dynamicRangePriority: 'weak' });
    expect(patchBankSlot(poorer, file, 0, weak, options).blocked).toEqual(['dynamicRangePriority']);
    expect(() => patchBankSlot(map, file, 7, settings(), options)).toThrow(RangeError);
    expect(() => patchBankSlot(map, new Uint8Array(9), 0, settings(), options)).toThrow('passt nicht');
    expect(() => readBankSlots(map, new Uint8Array(9), all)).toThrow('passt nicht');
  });

  it('knows the codes of the colour, which follow no line', () => {
    const codes = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((color) => {
      const { file } = sample([{ name: 'A', settings: settings({ color }) }]);
      expect(readBankSlots(map, file, all)[0]?.settings.color).toBe(color);
      return file[map.base + 95];
    });
    expect(codes).toEqual([10, 9, 7, 8, 0, 6, 5, 4, 3]);
  });

  it('puts an empty slot in use, filled as the camera fills it', () => {
    const before = syntheticSettingsFile();
    before[map.filled + 2] = 0;
    // Settings of the moment: fine + RAW, and a focus mode that is not the one lying in the slot.
    before[1859] = 2;
    before[2111] = 1;
    const quality = map.base + map.step * 2 + 25;
    before[quality] = 0;
    expect(readBankSlots(map, before, all)[2]?.empty).toBe(true);
    const wanted = settings({ filmSimulation: 'acros', clarity: 2 });
    const patch = patchBankSlot(map, before, 2, wanted, { name: 'Korn', proven: mappedPlaces(map) });
    expect(patch.blocked).toEqual([]);
    expect(patch.file[map.filled + 2]).toBe(1);
    expect(patch.file[quality]).toBe(2);
    expect(patch.file[map.base + map.step * 2 + 128]).toBe(1);
    expect(readBankSlots(map, patch.file, all)[2]).toMatchObject({
      name: 'Korn',
      empty: false,
      settings: wanted,
    });
    expect(checksumRest(patch.file, excluded)).toBe(checksumRest(before, excluded));
    expect(differingOffsets(before, patch.file).every((at) => at < 0x124 || isBankOffset(map, at))).toBe(
      true,
    );
    // In use, the slot keeps everything that is no part of a recipe.
    patch.file[quality] = 4;
    const again = patchBankSlot(map, patch.file, 2, settings(), { name: 'Neu', proven: all });
    expect(again.file[quality]).toBe(4);
  });

  it('names what it cannot read', () => {
    const { file } = sample([{ name: 'A', settings: settings() }]);
    const odd = file.slice();
    odd[map.base + 75] = 99;
    expect(readBankSlots(map, odd, all)[0]?.issues).toEqual([
      { where: 'C1 filmSimulation', message: 'unbekannter Wert in der Datei', found: '99' },
    ]);
  });
});

describe('proving where a value lies', () => {
  const one = { name: 'Eins', settings: settings({ clarity: 2, color: 1 }) };
  const two = { name: 'Zwei', settings: settings({ clarity: -3, color: -2, filmSimulation: 'velvia' }) };

  it('takes two different values as proof, one alone as none', () => {
    expect(provenPlaces(unsure, [sample([one, one])]).has('clarity')).toBe(false);
    const proven = provenPlaces(unsure, [sample([one, two])]);
    expect(proven.has('clarity') && proven.has('color')).toBe(true);
    expect(proven.has('sharpness')).toBe(false);
    // Values from different backups count together.
    expect(provenPlaces(unsure, [sample([one]), sample([two])]).has('clarity')).toBe(true);
  });

  it('needs both shifts of a mode to vary, and keeps modes apart', () => {
    const wb = (shiftRed: number, shiftBlue: number) => ({
      name: 'WB',
      settings: settings({ whiteBalance: { mode: 'daylight', shiftRed, shiftBlue } }),
    });
    expect(provenPlaces(unsure, [sample([wb(1, 0), wb(2, 0)])]).has('shift:daylight')).toBe(false);
    const proven = provenPlaces(unsure, [sample([wb(1, 0), wb(2, -3)])]);
    expect(proven.has('shift:daylight')).toBe(true);
    expect(proven.has('shift:shade')).toBe(false);
  });

  it('drops a place on the first contradiction, even one of the map', () => {
    const good = sample([one, two]);
    const slots = good.slots.map((slot, index) =>
      index === 0 ? { ...slot, name: 'Anders', values: { ...slot.values, '0xD192': 3 } } : slot,
    );
    const proven = provenPlaces(unsure, [{ file: good.file, slots }]);
    expect(proven.has('filmSimulation')).toBe(false);
    expect(proven.has('name')).toBe(false);
    expect(proven.has('clarity')).toBe(true);
  });

  it('ignores files and values that say nothing', () => {
    const good = sample([one, two]);
    const before = mappedPlaces(unsure);
    expect(provenPlaces(unsure, [{ ...good, file: new Uint8Array(20) }])).toEqual(before);
    expect(
      provenPlaces(unsure, [
        {
          ...good,
          slots: [
            { index: 9, values: {} },
            { index: 1, values: {} },
          ],
        },
      ]),
    ).toEqual(before);
  });

  it('knows when what USB said about a slot still holds', () => {
    const proven = mappedPlaces(unsure);
    const { file } = sample([one, two]);
    const film = patchBankSlot(map, file, 0, settings({ clarity: 2, color: 1, filmSimulation: 'astia' }), {
      name: 'Neu',
      proven,
      current: one.settings,
    });
    expect(film.blocked).toEqual([]);
    expect(sameUnproven(map, file, film.file, 0, proven)).toBe(true);
    const clarity = patchBankSlot(map, file, 0, settings({ clarity: 1, color: 1 }), {
      name: 'Neu',
      proven: all,
    });
    expect(sameUnproven(map, file, clarity.file, 0, proven)).toBe(false);
    expect(sameUnproven(map, file, clarity.file, 1, proven)).toBe(true);
  });
});

describe('the checksum of a settings file', () => {
  it('leaves out the clock and the frame counters', () => {
    const file = syntheticSettingsFile();
    const later = file.slice();
    for (let offset = 0xf6bc; offset < 0xf72a; offset++) later[offset] = 0x5a;
    expect(checksumRest(later, excluded)).toBe(checksumRest(file, excluded));
    expect(checksumRest(later)).not.toBe(checksumRest(file));
    later[0x4000] = (later[0x4000] ?? 0) ^ 1;
    expect(checksumRest(later, excluded)).not.toBe(checksumRest(file, excluded));
  });
});
