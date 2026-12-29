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

/** Values the map has a code for in every mode. */
const storable = settingsArbitrary.filter(
  (value) => value.dynamicRangePriority === 'off' && value.whiteBalance.mode in map.shift.modes,
);

describe('C1-C7 in the settings file', () => {
  it('reads back what was written, in the right slot only, and moves the checksum along', () => {
    fc.assert(
      fc.property(storable, fc.integer({ min: 0, max: 6 }), (wanted, index) => {
        const before = syntheticSettingsFile();
        const patch = patchBankSlot(map, before, index, wanted, { name: 'Probe', proven: all });
        expect(patch.blocked).toEqual([]);
        const slot = readBankSlots(map, patch.file, all)[index]!;
        expect(slot.settings).toEqual(wanted);
        expect(slot.name).toBe('Probe');
        expect(slot.uncertain).toEqual([]);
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
    const proven = mappedPlaces(map);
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

  it('refuses values and modes the file has no code for', () => {
    const { file } = sample([{ name: 'A', settings: settings() }]);
    const options = { name: 'A', proven: all, current: settings() };
    const wb = (mode: RecipeSettings['whiteBalance']['mode']) =>
      settings({ whiteBalance: { mode, shiftRed: 1, shiftBlue: 0 } });
    expect(patchBankSlot(map, file, 0, wb('autoWhitePriority'), options).blocked).toEqual([
      'whiteBalance.mode',
      'whiteBalance.shiftRed',
      'whiteBalance.shiftBlue',
    ]);
    expect(patchBankSlot(map, file, 0, settings({ dynamicRangePriority: 'weak' }), options).blocked).toEqual([
      'dynamicRangePriority',
    ]);
    expect(() => patchBankSlot(map, file, 7, settings(), options)).toThrow(RangeError);
    expect(() => patchBankSlot(map, new Uint8Array(9), 0, settings(), options)).toThrow('passt nicht');
    expect(() => readBankSlots(map, new Uint8Array(9), all)).toThrow('passt nicht');
  });

  it('reads a never-set colour as neutral, but never writes that code', () => {
    const { file } = sample([{ name: 'A', settings: settings() }]);
    const at = map.base + 95;
    const unset = file.slice();
    unset[at] = 0;
    expect(readBankSlots(map, unset, all)[0]?.settings.color).toBe(0);
    const written = patchBankSlot(map, unset, 0, settings({ color: 4 }), { name: 'A', proven: all }).file;
    expect(written[at]).toBe(3);
    expect(patchBankSlot(map, written, 0, settings({ color: 0 }), { name: 'A', proven: all }).file[at]).toBe(
      7,
    );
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
    expect(provenPlaces(map, [sample([one, one])]).has('clarity')).toBe(false);
    const proven = provenPlaces(map, [sample([one, two])]);
    expect(proven.has('clarity') && proven.has('color')).toBe(true);
    expect(proven.has('sharpness')).toBe(false);
    // Values from different backups count together.
    expect(provenPlaces(map, [sample([one]), sample([two])]).has('clarity')).toBe(true);
  });

  it('needs both shifts of a mode to vary, and keeps modes apart', () => {
    const wb = (shiftRed: number, shiftBlue: number) => ({
      name: 'WB',
      settings: settings({ whiteBalance: { mode: 'daylight', shiftRed, shiftBlue } }),
    });
    expect(provenPlaces(map, [sample([wb(1, 0), wb(2, 0)])]).has('shift:daylight')).toBe(false);
    const proven = provenPlaces(map, [sample([wb(1, 0), wb(2, -3)])]);
    expect(proven.has('shift:daylight')).toBe(true);
    expect(proven.has('shift:shade')).toBe(false);
  });

  it('drops a place on the first contradiction, even one of the map', () => {
    const good = sample([one, two]);
    const slots = good.slots.map((slot, index) =>
      index === 0 ? { ...slot, name: 'Anders', values: { ...slot.values, '0xD192': 3 } } : slot,
    );
    const proven = provenPlaces(map, [{ file: good.file, slots }]);
    expect(proven.has('filmSimulation')).toBe(false);
    expect(proven.has('name')).toBe(false);
    expect(proven.has('clarity')).toBe(true);
  });

  it('ignores files and values that say nothing', () => {
    const good = sample([one, two]);
    const before = mappedPlaces(map);
    expect(provenPlaces(map, [{ ...good, file: new Uint8Array(20) }])).toEqual(before);
    expect(
      provenPlaces(map, [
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
    const proven = mappedPlaces(map);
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
