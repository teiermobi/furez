import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import mapJson from '../../maps/fs-map.x-e5.json';
import {
  canNameFsSlots,
  canWriteFs,
  checkFsFile,
  parseFsMap,
  patchFsSlot,
  readFsSlots,
  unexpectedDifferences,
} from './fs-codec';
import {
  applyEdits,
  differingOffsets,
  modelsMatch,
  readChecksum,
  settingsFileModel,
  isSameBody,
  settingsFileSerial,
} from './settings-file';
import { DEFAULT_SETTINGS, diffSettings } from '../recipe/recipe';
import type { RecipeSettings } from '../recipe/schema';
import { settingsArbitrary, syntheticSettingsFile } from '../test-support';

const map = parseFsMap(mapJson);
/** The same map with the monochrome fields not yet confirmed, to check how unconfirmed fields are treated. */
const cautious = parseFsMap({
  ...mapJson,
  fields: mapJson.fields.map((field) =>
    field.key.startsWith('monochromatic') ? { ...field, evidence: 'unverified' } : field,
  ),
});

/** A file whose FS slots hold valid codes (the synthetic body bytes are arbitrary). */
function fileWith(settings: RecipeSettings = DEFAULT_SETTINGS): Uint8Array {
  let file = syntheticSettingsFile();
  for (let slot = 0; slot < map.slots.length; slot++) file = patchFsSlot(map, file, slot, settings).file;
  return file;
}

const UNVERIFIED = ['monochromaticColor.warmCool', 'monochromaticColor.magentaGreen'];

describe('settings file', () => {
  it('reads header fields', () => {
    const file = syntheticSettingsFile();
    expect(settingsFileModel(file)).toBe('X-E5');
    expect(settingsFileSerial(file)).toBe('12345678ABCD');
    expect(modelsMatch('FUJIFILM X-E5', 'XE5')).toBe(true);
    expect(modelsMatch('X-E5', 'X-T5')).toBe(false);
  });
  it('knows a body whose number arrives one character short', () => {
    const usb = syntheticSettingsFile();
    const numbered = (number: string) => {
      const file = usb.slice();
      file.fill(0, 0x34, 0x54);
      file.set(new TextEncoder().encode(number), 0x34);
      return file;
    };
    expect(isSameBody(usb, usb)).toBe(true);
    expect(isSameBody(numbered('12345678ABC'), usb)).toBe(true);
    for (const other of ['', '1', '12345678AB', '12345678ABX', '12345678ABCE'])
      expect(isSameBody(numbered(other), usb), other).toBe(false);
  });

  it('moves the checksum with the byte sum', () => {
    const file = syntheticSettingsFile();
    const patched = applyEdits(file, [{ offset: 34760, value: (file[34760] ?? 0) + 3 }]);
    expect(readChecksum(patched)).toBe(readChecksum(file) + 3);
    expect(differingOffsets(file, patched)).toEqual([0x120, 34760]);
    expect(() => applyEdits(file, [{ offset: 0x120, value: 1 }])).toThrow();
    expect(() => applyEdits(file, [{ offset: 10, value: 256 }])).toThrow();
  });
});

describe('fs map', () => {
  it('loads and matches the Swift side', () => {
    expect(map.model).toBe('X-E5');
    expect(map.fileSize).toBe(70_524);
    expect(map.checksum.offset).toBe(0x120);
  });

  it('applies the firmware protection rule', () => {
    expect(canWriteFs(map, '1.12')).toBe(true);
    expect(canWriteFs(map, '9.99')).toBe(false);
  });

  it('refuses another model or size', () => {
    expect(checkFsFile(map, syntheticSettingsFile('X-T50'))).toMatchObject({ ok: false, reason: 'model' });
    expect(checkFsFile(map, syntheticSettingsFile('X-E5', 70_000))).toMatchObject({
      ok: false,
      reason: 'size',
    });
    expect(checkFsFile(map, new Uint8Array(100))).toMatchObject({ ok: false, reason: 'not-a-settings-file' });
  });
});

describe('FS slots', () => {
  it('changes exactly one byte for FS3 sharpness +1, where the source tested it', () => {
    const file = fileWith();
    const patch = patchFsSlot(map, file, 2, { ...DEFAULT_SETTINGS, sharpness: 1 });
    expect(patch.edits).toEqual([{ offset: 34760, value: 3 }]);
    expect(differingOffsets(file, patch.file)).toEqual([0x120, 34760]);
  });

  it('round-trips every recipe through every slot (confirmed fields)', () => {
    fc.assert(
      fc.property(settingsArbitrary, fc.integer({ min: 0, max: 2 }), (settings, slot) => {
        const target = { ...settings, dynamicRangePriority: 'off' as const };
        const patch = patchFsSlot(map, fileWith(), slot, target);
        const read = readFsSlots(map, patch.file)[slot];
        const skipped = [
          ...patch.unsupported,
          ...(patch.unsupported.includes('whiteBalance.mode') ? ['whiteBalance.kelvin'] : []),
        ];
        const differences = diffSettings(target, read?.settings ?? DEFAULT_SETTINGS).filter(
          (change) => !skipped.includes(change.path),
        );
        return differences.length === 0;
      }),
      { numRuns: 60 },
    );
  });

  it('leaves the other slots untouched', () => {
    const file = fileWith();
    const patch = patchFsSlot(map, file, 0, {
      ...DEFAULT_SETTINGS,
      filmSimulation: 'classicChrome',
      shadow: 2,
    });
    const [fs1, fs2, fs3] = readFsSlots(map, patch.file);
    expect(fs1?.settings.filmSimulation).toBe('classicChrome');
    expect(fs2?.settings).toEqual(readFsSlots(map, file)[1]?.settings);
    expect(fs3?.settings).toEqual(readFsSlots(map, file)[2]?.settings);
  });

  it('keeps unconfirmed and unmapped fields and says so', () => {
    const patch = patchFsSlot(cautious, fileWith(), 1, {
      ...DEFAULT_SETTINGS,
      filmSimulation: 'acros',
      monochromaticColor: { warmCool: 2, magentaGreen: -1 },
      dynamicRangePriority: 'strong',
    });
    expect(patch.kept.sort()).toEqual([
      'dynamicRangePriority',
      'monochromaticColor.magentaGreen',
      'monochromaticColor.warmCool',
    ]);
  });

  it('writes the white balance shift where it was found on the camera, one byte per slot', () => {
    const file = fileWith();
    const patch = patchFsSlot(map, file, 0, {
      ...DEFAULT_SETTINGS,
      whiteBalance: { mode: 'auto', shiftRed: -7, shiftBlue: -7 },
    });
    // Measured on an X-E5 (fw 1.12): FS1 R0/B0 to R-7/B-7 changed exactly these two bytes from 9 to 16.
    expect(patch.edits).toEqual([
      { offset: 34792, value: 16 },
      { offset: 34798, value: 16 },
    ]);
    const second = patchFsSlot(map, file, 1, {
      ...DEFAULT_SETTINGS,
      whiteBalance: { mode: 'auto', shiftRed: 2, shiftBlue: -2 },
    });
    expect(second.edits).toEqual([
      { offset: 34793, value: 7 },
      { offset: 34799, value: 11 },
    ]);
    expect(readFsSlots(map, second.file)[1]?.settings.whiteBalance).toMatchObject({
      shiftRed: 2,
      shiftBlue: -2,
    });
  });

  it('reports white balance modes the file has no code for', () => {
    const patch = patchFsSlot(map, fileWith(), 0, {
      ...DEFAULT_SETTINGS,
      whiteBalance: { mode: 'autoWhitePriority', shiftRed: 0, shiftBlue: 0 },
    });
    expect(patch.unsupported).toEqual(['whiteBalance.mode']);
    expect(patch.edits).toEqual([]);
  });

  it('writes monochrome warm/cool and magenta/green where they were found on the camera', () => {
    // Measured on an X-E5 (fw 1.12): FS1 WC +7/MG +7 stored 11 and 11; MG +10 then changed only 34737, to 8.
    const file = fileWith({ ...DEFAULT_SETTINGS, filmSimulation: 'acros' });
    const patch = patchFsSlot(map, file, 0, {
      ...DEFAULT_SETTINGS,
      filmSimulation: 'acros',
      monochromaticColor: { warmCool: 7, magentaGreen: 10 },
    });
    expect(patch.edits).toEqual([
      { offset: 34731, value: 11 },
      { offset: 34737, value: 8 },
    ]);
    expect(readFsSlots(map, patch.file)[0]?.settings.monochromaticColor).toEqual({
      warmCool: 7,
      magentaGreen: 10,
    });
    const far = patchFsSlot(map, file, 2, {
      ...DEFAULT_SETTINGS,
      filmSimulation: 'acros',
      monochromaticColor: { warmCool: -18, magentaGreen: 18 },
    });
    expect(readFsSlots(map, far.file)[2]?.settings.monochromaticColor).toEqual({
      warmCool: -18,
      magentaGreen: 18,
    });
  });

  it('marks unconfirmed fields as uncertain when reading', () => {
    const slots = readFsSlots(cautious, fileWith());
    expect(slots.map((slot) => slot.slot)).toEqual(['FS1', 'FS2', 'FS3']);
    expect(slots[0]?.uncertain.sort()).toEqual([...UNVERIFIED].sort());
    // On the X-E5 every mapped field is confirmed now.
    expect(readFsSlots(map, fileWith())[0]?.uncertain).toEqual([]);
  });

  it('reports unknown codes instead of guessing', () => {
    const file = fileWith();
    const broken = applyEdits(file, [{ offset: 1991, value: 99 }]);
    expect(readFsSlots(map, broken)[0]?.issues[0]).toMatchObject({
      where: 'FS1 filmSimulation',
      found: '99',
    });
  });

  it('separates bookkeeping from real differences', () => {
    const sent = fileWith();
    const back = new Uint8Array(sent);
    back[0xf6c0] = 0x42;
    back[0x120] = (back[0x120] ?? 0) ^ 1;
    expect(unexpectedDifferences(map, sent, back)).toEqual([]);
    back[34760] = 9;
    expect(unexpectedDifferences(map, sent, back)).toEqual([34760]);
  });

  describe('recipe names', () => {
    const at = 5964;
    /** Like a real X-E5: nothing stored where the names go, recipes switched on. */
    function cameraFile(): Uint8Array {
      const edits = Array.from({ length: 100 }, (_, index) => ({ offset: at + index, value: 0 }));
      return applyEdits(fileWith(), edits);
    }
    const chrome = { ...DEFAULT_SETTINGS, filmSimulation: 'classicChrome' as const };

    it('leaves the name for the interface on the camera and reads it back', () => {
      const patch = patchFsSlot(map, cameraFile(), 1, chrome, { name: 'Grüne Straße – Abend' });
      const text = (from: number, length: number) =>
        String.fromCharCode(...patch.file.subarray(from, from + length));
      expect(text(at, 4)).toBe('FZN1');
      // Second slot: film code 15 (Classic Chrome), the name, zeros.
      expect(patch.file[at + 4 + 32]).toBe(15);
      expect(text(at + 4 + 33, 23)).toBe('Gruene Strasse - Abend\0');
      expect(readFsSlots(map, patch.file).map((slot) => slot.name)).toEqual([
        undefined,
        'Gruene Strasse - Abend',
        undefined,
      ]);
      const sum = (file: Uint8Array) => file.subarray(0x124).reduce((total, byte) => total + byte, 0);
      const before = cameraFile();
      expect(readChecksum(patch.file) - readChecksum(before)).toBe(sum(patch.file) - sum(before));
    });

    it('keeps the names of the other slots and replaces a longer old one completely', () => {
      const first = patchFsSlot(map, cameraFile(), 0, chrome, { name: 'Ein recht langer Name' }).file;
      const second = patchFsSlot(map, first, 2, chrome, { name: 'Tri-X' }).file;
      const third = patchFsSlot(map, second, 0, chrome, { name: 'Kurz' }).file;
      expect(readFsSlots(map, third).map((slot) => slot.name)).toEqual(['Kurz', undefined, 'Tri-X']);
      expect(patchFsSlot(map, third, 0, chrome, { name: 'Kurz' }).edits).toEqual([]);
    });

    it('drops the name when the film was changed on the camera, or a write brings none', () => {
      const file = patchFsSlot(map, cameraFile(), 0, chrome, { name: 'Chrome' }).file;
      expect(readFsSlots(map, applyEdits(file, [{ offset: 1991, value: 1 }]))[0]?.name).toBeUndefined();
      expect(readFsSlots(map, patchFsSlot(map, file, 0, chrome).file)[0]?.name).toBeUndefined();
    });

    it('writes no name over something else', () => {
      const taken = applyEdits(cameraFile(), [{ offset: at + 50, value: 1 }]);
      expect(canNameFsSlots(map, cameraFile())).toBe(true);
      expect(canNameFsSlots(map, taken)).toBe(false);
      const patch = patchFsSlot(map, taken, 0, chrome, { name: 'Chrome' });
      expect(patch.edits.filter((edit) => edit.offset >= at && edit.offset < at + 100)).toEqual([]);
    });
  });

  it('turns the recipe on when the camera only used the film', () => {
    const off = applyEdits(fileWith(), [
      { offset: 34501, value: 0 },
      { offset: 34507, value: 0 },
    ]);
    expect(readFsSlots(map, off).map((slot) => slot.recipeOn)).toEqual([true, false, true]);
    const patch = patchFsSlot(map, off, 1, DEFAULT_SETTINGS);
    expect(patch.edits).toEqual([
      { offset: 34501, value: 1 },
      { offset: 34507, value: 1 },
    ]);
  });

  it('refuses an invalid slot', () => {
    expect(() => patchFsSlot(map, fileWith(), 3, DEFAULT_SETTINGS)).toThrow();
  });
});
