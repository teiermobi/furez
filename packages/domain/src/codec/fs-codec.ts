import { z } from 'zod';
import { DEFAULT_SETTINGS, normalizeSettings, readSetting, type SettingsPath } from '../recipe/recipe';
import { WHITE_BALANCE_MODES, type RecipeSettings, type WhiteBalanceMode } from '../recipe/schema';
import type { Issue } from '../result';
import { assign, codingSchema, decodeValue, encodeValue, FIELD_PATHS, rawEdits, readRaw } from './fields';
import {
  applyEdits,
  differingOffsets,
  isSettingsFile,
  modelsMatch,
  settingsFileModel,
  type ByteEdit,
} from './settings-file';
import { cameraSlotName } from './slot-codec';

/**
 * FS1–FS3 in the settings file, driven by an offset map (`maps/fs-map.<model>.json`, ADR 0002).
 * The map's labels are the recipe schema's ids, so no second name table exists.
 */
const fieldSchema = codingSchema.extend({
  key: z.string(),
  offset: z.number().int().nonnegative(),
  step: z.number().int().nonnegative(),
  /** White-balance shifts: every mode keeps its own pair, this far from `offset`. */
  modes: z.partialRecord(z.enum(WHITE_BALANCE_MODES), z.number().int().nonnegative()).optional(),
});
type FsField = z.infer<typeof fieldSchema>;

export const fsMapSchema = z.object({
  schema: z.literal(1),
  model: z.string(),
  fileSize: z.number().int().positive(),
  slots: z.array(z.string()).min(1),
  firmware: z.object({ verifiedBySource: z.array(z.string()), verifiedHere: z.array(z.string()) }),
  checksum: z.object({
    offset: z.number().int(),
    kind: z.literal('additive-u32le'),
    /** Areas the camera leaves out of the sum: its clock and frame counters. First and last offset. */
    excluded: z.array(z.tuple([z.number().int(), z.number().int()])).optional(),
  }),
  volatile: z.array(z.tuple([z.number().int(), z.number().int()])),
  /** The camera's "FS RECIPE Off/On" per slot; off, the slot only uses its film simulation. */
  recipeSwitch: z
    .object({
      offsets: z.array(z.number().int().nonnegative()).min(1),
      step: z.number().int().positive(),
      on: z.number().int().positive(),
    })
    .optional(),
  /** Where recipe names go. The camera itself has no name for an FS slot; the FUREZ interface on it reads these. */
  names: z
    .object({
      offset: z.number().int().nonnegative(),
      magic: z.string().length(4),
      step: z.number().int().positive(),
      maxLength: z.number().int().positive(),
    })
    .optional(),
  fields: z.array(fieldSchema),
  sources: z.array(z.string()),
});
export type FsMap = z.infer<typeof fsMapSchema>;

/** Recipe fields a map may not know the place of: an FS write leaves them as they are on the camera. */
const MAY_BE_UNMAPPED: readonly SettingsPath[] = ['dynamicRangePriority'];

/** Where `field` lies for a slot whose white balance is `mode`; nowhere if the map does not know that mode's shifts. */
function placeOf(field: FsField, slot: number, mode: WhiteBalanceMode): number | undefined {
  const away = field.modes ? field.modes[mode] : 0;
  return away === undefined ? undefined : field.offset + slot * field.step + away;
}

export function parseFsMap(json: unknown): FsMap {
  return fsMapSchema.parse(json);
}

export type FsFileCheck =
  { ok: true } | { ok: false; reason: 'not-a-settings-file' | 'model' | 'size'; detail: string };

export function checkFsFile(map: FsMap, file: Uint8Array): FsFileCheck {
  if (!isSettingsFile(file))
    return { ok: false, reason: 'not-a-settings-file', detail: 'beginnt nicht mit FUJIFILM' };
  const model = settingsFileModel(file);
  if (!modelsMatch(model, map.model)) {
    return { ok: false, reason: 'model', detail: `Datei von ${model}, Tabelle für ${map.model}` };
  }
  if (file.length !== map.fileSize) {
    return { ok: false, reason: 'size', detail: `${file.length} statt ${map.fileSize} Bytes` };
  }
  return { ok: true };
}

/** The protection rule: write FS only on firmware the map was confirmed on. */
export function canWriteFs(map: FsMap, firmware: string): boolean {
  return [...map.firmware.verifiedBySource, ...map.firmware.verifiedHere].includes(firmware);
}

export interface FsSlot {
  slot: string;
  /** Whether the camera uses the recipe; off, the slot only sets the film simulation. */
  recipeOn: boolean;
  /** The recipe name the app left for this slot, as long as the slot still holds that film. */
  name?: string;
  settings: RecipeSettings;
  /** Read from offsets that are not confirmed yet. */
  uncertain: SettingsPath[];
  issues: Issue[];
}

export function readFsSlots(map: FsMap, file: Uint8Array): FsSlot[] {
  const check = checkFsFile(map, file);
  if (!check.ok) throw new Error(`Einstellungsdatei passt nicht: ${check.detail}`);
  return map.slots.map((slot, index) => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    const uncertain: SettingsPath[] = [];
    const issues: Issue[] = [];
    for (const field of map.fields) {
      const path = FIELD_PATHS[field.key];
      if (!path) continue;
      // The map lists the white balance before its shifts, so the mode is known here.
      const place = placeOf(field, index, settings.whiteBalance.mode);
      if (place === undefined) continue;
      const raw = readRaw(file, place, field.size);
      const value = decodeValue(field, raw);
      if (value === undefined) {
        issues.push({
          where: `${slot} ${path}`,
          message: 'unbekannter Wert in der Datei',
          found: String(raw),
        });
        continue;
      }
      const problem = assign(settings, path, value);
      if (problem) issues.push({ where: `${slot} ${path}`, message: problem, found: String(value) });
      if (field.evidence === 'unverified') uncertain.push(path);
    }
    const name = readFsName(map, file, index);
    return {
      slot,
      recipeOn: switchEdits(map, file, index).length === 0,
      ...(name === undefined ? {} : { name }),
      settings: normalizeSettings(settings),
      uncertain,
      issues,
    };
  });
}

export interface FsPatch {
  file: Uint8Array;
  /** Recipe fields this write cannot set (offset unconfirmed or unknown); the camera keeps its values. */
  kept: SettingsPath[];
  /** Values the map has no code or place for; the camera keeps its values. */
  unsupported: SettingsPath[];
  edits: ByteEdit[];
}

export interface FsPatchOptions {
  /** Also write fields whose offsets are unconfirmed. Only for synthetic files (the camera simulator). */
  includeUnverified?: boolean;
  /** Recipe name to leave for the slot; without it an old name of the slot is removed. */
  name?: string;
}

/** A copy of `file` with `target` in slot `slotIndex` (0-based). Only confirmed fields that apply are written. */
export function patchFsSlot(
  map: FsMap,
  file: Uint8Array,
  slotIndex: number,
  target: RecipeSettings,
  options: FsPatchOptions = {},
): FsPatch {
  const check = checkFsFile(map, file);
  if (!check.ok) throw new Error(`Einstellungsdatei passt nicht: ${check.detail}`);
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= map.slots.length) {
    throw new RangeError(`Slot ${slotIndex + 1} gibt es nicht`);
  }
  const wanted = normalizeSettings(target);
  const current = readFsSlots(map, file)[slotIndex];
  const edits: ByteEdit[] = [];
  const kept = new Set<SettingsPath>();
  const unsupported: SettingsPath[] = [];

  for (const field of map.fields) {
    const path = FIELD_PATHS[field.key];
    if (!path || !applies(wanted, path)) continue;
    const value = readSetting(wanted, path);
    if (value === undefined) continue;
    if (field.evidence === 'unverified' && !options.includeUnverified) {
      if (current && readSetting(current.settings, path) !== value) kept.add(path);
      continue;
    }
    const raw = encodeValue(field, value);
    const place = placeOf(field, slotIndex, wanted.whiteBalance.mode);
    if (raw === undefined || place === undefined) {
      unsupported.push(path);
      continue;
    }
    edits.push(...rawEdits(file, place, field.size, raw));
  }
  const mapped = new Set(map.fields.map((field) => FIELD_PATHS[field.key]));
  for (const path of MAY_BE_UNMAPPED) {
    if (!mapped.has(path) && readSetting(wanted, path) !== readSetting(DEFAULT_SETTINGS, path))
      kept.add(path);
  }
  edits.push(...switchEdits(map, file, slotIndex));
  edits.push(...nameEdits(map, applyEdits(file, edits, map.checksum.offset), slotIndex, options.name));
  return { file: applyEdits(file, edits, map.checksum.offset), kept: [...kept], unsupported, edits };
}

/** The edits that turn the slot's recipe on. */
function switchEdits(map: FsMap, file: Uint8Array, slot: number): ByteEdit[] {
  const { recipeSwitch } = map;
  if (!recipeSwitch) return [];
  return recipeSwitch.offsets
    .map((offset) => ({ offset: offset + recipeSwitch.step * slot, value: recipeSwitch.on }))
    .filter((edit) => file[edit.offset] !== edit.value);
}

/** Whether the file has room for names: the place is ours already, or nothing is stored there. */
export function canNameFsSlots(map: FsMap, file: Uint8Array): boolean {
  if (!map.names) return false;
  const area = file.subarray(map.names.offset, map.names.offset + nameAreaSize(map.names, map.slots.length));
  return hasMagic(map.names, file) || area.every((byte) => byte === 0);
}

/** Whether an offset belongs to the names. A camera that drops them still has the recipe itself. */
export function isFsNameOffset(map: FsMap, offset: number): boolean {
  if (!map.names) return false;
  const { offset: start } = map.names;
  return offset >= start && offset < start + nameAreaSize(map.names, map.slots.length);
}

type FsNames = NonNullable<FsMap['names']>;

function nameAreaSize(names: FsNames, slots: number): number {
  return names.magic.length + names.step * slots;
}

function hasMagic(names: FsNames, file: Uint8Array): boolean {
  return Array.from(names.magic).every((char, index) => file[names.offset + index] === char.charCodeAt(0));
}

function filmCode(map: FsMap, file: Uint8Array, slot: number): number {
  const film = map.fields.find((field) => field.key === 'filmSimulation');
  return film ? readRaw(file, film.offset + slot * film.step, film.size) : 0;
}

function readFsName(map: FsMap, file: Uint8Array, slot: number): string | undefined {
  const names = map.names;
  if (!names || !hasMagic(names, file)) return undefined;
  const start = names.offset + names.magic.length + names.step * slot;
  if (file[start] !== filmCode(map, file, slot)) return undefined;
  let name = '';
  for (const byte of file.subarray(start + 1, start + 1 + names.maxLength)) {
    if (byte < 0x20 || byte > 0x7e) break;
    name += String.fromCharCode(byte);
  }
  return name === '' ? undefined : name;
}

/** The edits that leave `name` for a slot in `file`, which already holds the slot's new settings. */
function nameEdits(map: FsMap, file: Uint8Array, slot: number, name = ''): ByteEdit[] {
  const names = map.names;
  if (!names || !canNameFsSlots(map, file)) return [];
  const text = cameraSlotName(name).slice(0, names.maxLength);
  if (text === '' && !hasMagic(names, file)) return [];
  const start = names.offset + names.magic.length + names.step * slot;
  const wanted = new Uint8Array(names.step);
  if (text !== '') wanted.set([filmCode(map, file, slot), ...new TextEncoder().encode(text)]);
  const bytes: ByteEdit[] = Array.from(names.magic, (char, index) => ({
    offset: names.offset + index,
    value: char.charCodeAt(0),
  }));
  wanted.forEach((value, index) => bytes.push({ offset: start + index, value }));
  return bytes.filter((edit) => file[edit.offset] !== edit.value);
}

/** Offsets where the read-back differs from what was sent, ignoring the camera's own bookkeeping. */
export function unexpectedDifferences(map: FsMap, sent: Uint8Array, readBack: Uint8Array): number[] {
  return differingOffsets(sent, readBack).filter(
    (offset) => !map.volatile.some(([start, end]) => offset >= start && offset <= end),
  );
}

/** Fields whose value only matters in some situations; others keep whatever the file has. */
export function applies(settings: RecipeSettings, path: SettingsPath): boolean {
  switch (path) {
    case 'whiteBalance.kelvin':
      return settings.whiteBalance.mode === 'kelvin';
    case 'dynamicRange':
    case 'highlight':
    case 'shadow':
      return settings.dynamicRangePriority === 'off';
    default:
      return true;
  }
}
