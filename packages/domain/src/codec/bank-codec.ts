import { z } from 'zod';
import { DEFAULT_SETTINGS, normalizeSettings, readSetting, type SettingsPath } from '../recipe/recipe';
import {
  acceptsMonochromaticColor,
  isMonochrome,
  WHITE_BALANCE_MODES,
  type RecipeSettings,
  type WhiteBalanceMode,
} from '../recipe/schema';
import type { Issue } from '../result';
import { assign, codingSchema, decodeValue, encodeValue, FIELD_PATHS, rawEdits, readRaw } from './fields';
import { applies } from './fs-codec';
import { applyEdits, isSettingsFile, modelsMatch, settingsFileModel, type ByteEdit } from './settings-file';
import { cameraSlotName, decodeSlot, type RawSlotValues } from './slot-codec';

/**
 * C1-C7 inside the settings file. Over USB the camera takes them value by value and this place is never touched;
 * over Bluetooth the file is the only way in. Where a value lies was found by holding backups against the values the
 * camera gave over USB at the same moment, and then with the maker's own firmware in the emulator for every value. A
 * place the map does not vouch for counts as proven once two different values matched there in backups of this body and
 * none ever contradicted; everything else is read as "uncertain" and never written.
 */
const evidence = z.enum(['here', 'firmware', 'unverified']);
export const bankMapSchema = z.object({
  schema: z.literal(1),
  model: z.string(),
  fileSize: z.number().int().positive(),
  slots: z.array(z.string()).min(1),
  /** Offsets below count from `base + step * slot`. */
  base: z.number().int().positive(),
  step: z.number().int().positive(),
  /** First and last byte of one slot's record. */
  record: z.tuple([z.number().int(), z.number().int()]),
  name: z.object({ offset: z.number().int(), size: z.number().int(), maxLength: z.number().int() }),
  /** One byte per slot, this is the one of C1: 1 once the slot is in use, 0 while the camera shows it as empty. */
  filled: z.number().int().positive(),
  /**
   * What the camera puts into an empty slot before anything else: its settings of that moment. Three numbers each: to
   * (from the slot's base), from (from the start of the file), how many bytes.
   */
  fill: z.array(z.number().int()).refine((list) => list.length % 3 === 0),
  /** White-balance shifts: every mode keeps its own pair, in a table. */
  shift: z.object({
    red: z.number().int(),
    blue: z.number().int(),
    step: z.number().int(),
    size: z.union([z.literal(1), z.literal(2)]),
    scale: z.number(),
    add: z.number(),
    modes: z.partialRecord(
      z.enum(WHITE_BALANCE_MODES),
      z.object({ entry: z.number().int().nonnegative(), evidence }),
    ),
  }),
  fields: z.array(codingSchema.extend({ key: z.string(), offset: z.number().int() })),
  sources: z.array(z.string()),
});
export type BankMap = z.infer<typeof bankMapSchema>;

export function parseBankMap(json: unknown): BankMap {
  return bankMapSchema.parse(json);
}

/** One place whose meaning can be proven: a recipe field, the shifts of one white-balance mode, or the name. */
type Place = SettingsPath | `shift:${WhiteBalanceMode}` | 'name';
export type ProvenPlaces = ReadonlySet<Place>;

const SHIFTS: readonly SettingsPath[] = ['whiteBalance.shiftRed', 'whiteBalance.shiftBlue'];

/** One value of a slot as it lies in the file. */
interface Cell {
  path: SettingsPath;
  place: Place;
  offset: number;
  size: number;
  read: (raw: number) => string | number | undefined;
  write: (value: string | number) => number | undefined;
}

/** Every value of a slot with its place; the shifts are those of white-balance mode `mode`. */
function cells(map: BankMap, slot: number, mode: WhiteBalanceMode): Cell[] {
  const base = map.base + map.step * slot;
  const list = map.fields.flatMap((field): Cell[] => {
    const path = FIELD_PATHS[field.key];
    if (!path) return [];
    return [
      {
        path,
        place: path,
        offset: base + field.offset,
        size: field.size,
        read: (raw) => decodeValue(field, raw),
        write: (value) => encodeValue(field, value),
      },
    ];
  });
  const entry = map.shift.modes[mode];
  if (!entry) return list;
  const coding = {
    size: map.shift.size,
    evidence: entry.evidence,
    decode: { linear: { scale: map.shift.scale, offset: map.shift.add } },
  };
  return [
    ...list,
    ...SHIFTS.map((path, index): Cell => ({
      path,
      place: `shift:${mode}`,
      offset: base + (index === 0 ? map.shift.red : map.shift.blue) + map.shift.step * entry.entry,
      size: map.shift.size,
      read: (raw) => decodeValue(coding, raw),
      write: (value) => encodeValue(coding, value),
    })),
  ];
}

/** What the map itself claims to be measured. */
export function mappedPlaces(map: BankMap): Set<Place> {
  const places = new Set<Place>(['name']);
  for (const field of map.fields) {
    const path = FIELD_PATHS[field.key];
    if (path && field.evidence !== 'unverified') places.add(path);
  }
  for (const [mode, entry] of Object.entries(map.shift.modes))
    if (entry.evidence !== 'unverified') places.add(`shift:${mode as WhiteBalanceMode}`);
  return places;
}

/** Every place there is. Only for made-up files (the camera simulator, tests), never for a real camera. */
export function everyPlace(map: BankMap): Set<Place> {
  const places = new Set<Place>(['name']);
  for (const field of map.fields) {
    const path = FIELD_PATHS[field.key];
    if (path) places.add(path);
  }
  for (const mode of Object.keys(map.shift.modes)) places.add(`shift:${mode as WhiteBalanceMode}`);
  return places;
}

/** A settings file and what the camera said over USB about C1-C7 at the same moment. */
export interface BankSample {
  file: Uint8Array;
  slots: readonly { index: number; name?: string | null; values: RawSlotValues }[];
}

/**
 * The places that are proven: the map's own, plus every place where these samples show two different values and no
 * contradiction. One contradiction anywhere takes a place out, also one the map vouches for.
 */
export function provenPlaces(map: BankMap, samples: readonly BankSample[]): Set<Place> {
  const seen = new Map<Place, Set<string>>();
  const wrong = new Set<Place>();
  for (const { file, slots } of samples) {
    if (!isBankFile(map, file)) continue;
    for (const slot of slots) {
      const index = slot.index - 1;
      if (index < 0 || index >= map.slots.length) continue;
      const decoded = decodeSlot(slot.values);
      if (decoded.issues.length > 0) continue;
      const { settings } = decoded;
      if (readName(map, file, index) !== (slot.name ?? '')) wrong.add('name');
      for (const cell of cells(map, index, settings.whiteBalance.mode)) {
        if (!matters(settings, cell.path)) continue;
        const raw = readRaw(file, cell.offset, cell.size);
        const value = readSetting(settings, cell.path);
        if (value === undefined) continue;
        if (cell.read(raw) !== value) {
          wrong.add(cell.place);
          continue;
        }
        // A value beside the line (never set) agrees, but proves nothing about the line.
        if (cell.write(value) !== raw) continue;
        const values = seen.get(cell.place) ?? new Set<string>();
        // Both shifts have to vary for the pair to count.
        values.add(`${cell.path}=${value}`);
        seen.set(cell.place, values);
      }
    }
  }
  const proven = mappedPlaces(map);
  for (const [place, values] of seen) {
    const paths = place.startsWith('shift:') ? SHIFTS : [place];
    if (paths.every((path) => [...values].filter((value) => value.startsWith(`${path}=`)).length >= 2))
      proven.add(place);
  }
  for (const place of wrong) proven.delete(place);
  return proven;
}

export function isBankFile(map: BankMap, file: Uint8Array): boolean {
  return (
    isSettingsFile(file) && modelsMatch(settingsFileModel(file), map.model) && file.length === map.fileSize
  );
}

export interface BankSlot {
  slot: string;
  name: string;
  /** Never used: the camera shows it as empty and cannot switch to it, whatever values lie there. */
  empty: boolean;
  settings: RecipeSettings;
  /** Read from a place that is not proven. */
  uncertain: SettingsPath[];
  issues: Issue[];
}

export function readBankSlots(map: BankMap, file: Uint8Array, proven: ProvenPlaces): BankSlot[] {
  if (!isBankFile(map, file)) throw new Error('Einstellungsdatei passt nicht zur Tabelle');
  return map.slots.map((slot, index) => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    const uncertain: SettingsPath[] = [];
    const issues: (Issue & { path: SettingsPath })[] = [];
    const take = (cell: Cell): void => {
      const raw = readRaw(file, cell.offset, cell.size);
      const value = cell.read(raw);
      const problem =
        value === undefined ? 'unbekannter Wert in der Datei' : assign(settings, cell.path, value);
      if (problem)
        issues.push({ path: cell.path, where: `${slot} ${cell.path}`, message: problem, found: String(raw) });
      if (!proven.has(cell.place)) uncertain.push(cell.path);
    };
    const all = cells(map, index, 'auto').filter((cell) => !SHIFTS.includes(cell.path));
    all.forEach(take);
    cells(map, index, settings.whiteBalance.mode)
      .filter((cell) => SHIFTS.includes(cell.path))
      .forEach(take);
    return {
      slot,
      name: readName(map, file, index),
      empty: isEmpty(map, file, index),
      settings: normalizeSettings(settings),
      uncertain: uncertain.filter((path) => matters(settings, path)),
      issues: issues
        .filter((issue) => matters(settings, issue.path))
        .map(({ where, message, found }) => ({ where, message, found })),
    };
  });
}

export interface BankPatch {
  file: Uint8Array;
  /** What differs but cannot be written, because its place is not proven. The write must not run then. */
  blocked: SettingsPath[];
}

/**
 * A copy of `file` with `target` in slot `index` (0-based). `current`: what the slot is known to hold. An empty slot first
 * gets what the camera itself would put there, so that image quality, focus and the rest are those in use.
 */
export function patchBankSlot(
  map: BankMap,
  before: Uint8Array,
  index: number,
  target: RecipeSettings,
  options: { name: string; proven: ProvenPlaces; current?: RecipeSettings },
): BankPatch {
  if (!isBankFile(map, before)) throw new Error('Einstellungsdatei passt nicht zur Tabelle');
  if (!Number.isInteger(index) || index < 0 || index >= map.slots.length)
    throw new RangeError(`Slot ${index + 1} gibt es nicht`);
  const wanted = normalizeSettings(target);
  const blocked: SettingsPath[] = [];
  const file = isEmpty(map, before, index) ? filledSlot(map, before, index) : before;
  const edits: ByteEdit[] = [];
  for (const cell of cells(map, index, wanted.whiteBalance.mode)) {
    if (!applies(wanted, cell.path) || !matters(wanted, cell.path)) continue;
    const value = readSetting(wanted, cell.path);
    if (value === undefined) continue;
    if (!options.proven.has(cell.place)) {
      const known = options.current && matters(options.current, cell.path);
      const sameMode = options.current?.whiteBalance.mode === wanted.whiteBalance.mode;
      const same =
        known &&
        readSetting(options.current ?? wanted, cell.path) === value &&
        (sameMode || !cell.place.startsWith('shift:'));
      if (!same) blocked.push(cell.path);
      continue;
    }
    const raw = readRaw(file, cell.offset, cell.size);
    if (cell.read(raw) === value) continue;
    const next = cell.write(value);
    if (next === undefined) blocked.push(cell.path);
    else edits.push(...rawEdits(file, cell.offset, cell.size, next));
  }
  if (!map.shift.modes[wanted.whiteBalance.mode]) blocked.push(...SHIFTS);
  const text = cameraSlotName(options.name).slice(0, map.name.maxLength);
  if (text !== '' && options.proven.has('name') && text !== readName(map, file, index)) {
    const bytes = new Uint8Array(map.name.size);
    bytes.set(new TextEncoder().encode(text));
    const start = map.base + map.step * index + map.name.offset;
    bytes.forEach((value, at) => {
      if (file[start + at] !== value) edits.push({ offset: start + at, value });
    });
  }
  return { file: applyEdits(file, edits), blocked };
}

/** Whether the camera has slot `index` as never used. */
function isEmpty(map: BankMap, file: Uint8Array, index: number): boolean {
  return file[map.filled + index] === 0;
}

/** `file` with slot `index` in use and filled from the settings of the moment, as when it is stored at the camera. */
function filledSlot(map: BankMap, file: Uint8Array, index: number): Uint8Array {
  const base = map.base + map.step * index;
  const edits: ByteEdit[] = [{ offset: map.filled + index, value: 1 }];
  for (let at = 0; at + 2 < map.fill.length; at += 3) {
    const [to = 0, from = 0, size = 0] = map.fill.slice(at, at + 3);
    for (let byte = 0; byte < size; byte++)
      edits.push({ offset: base + to + byte, value: file[from + byte] ?? 0 });
  }
  return applyEdits(file, edits);
}

/**
 * Whether two files agree in everything of slot `index` that is not proven. Then what the camera said over USB about
 * those values when one file was made still holds for the other.
 */
export function sameUnproven(
  map: BankMap,
  a: Uint8Array,
  b: Uint8Array,
  index: number,
  proven: ProvenPlaces,
): boolean {
  const base = map.base + map.step * index;
  const known = new Set<number>();
  const cover = (offset: number, size: number): void => {
    for (let byte = 0; byte < size; byte++) known.add(offset + byte);
  };
  for (const mode of WHITE_BALANCE_MODES)
    for (const cell of cells(map, index, mode)) if (proven.has(cell.place)) cover(cell.offset, cell.size);
  if (proven.has('name')) cover(base + map.name.offset, map.name.size);
  for (let offset = base + map.record[0]; offset <= base + map.record[1]; offset++)
    if (!known.has(offset) && a[offset] !== b[offset]) return false;
  return true;
}

/** Whether an offset belongs to C1-C7. */
export function isBankOffset(map: BankMap, offset: number): boolean {
  const last = map.base + map.step * (map.slots.length - 1);
  return (
    (offset >= map.base + map.record[0] && offset <= last + map.record[1]) ||
    (offset >= map.filled && offset < map.filled + map.slots.length)
  );
}

/** Whether a value means anything for these settings; others hold whatever was there before. */
function matters(settings: RecipeSettings, path: SettingsPath): boolean {
  switch (path) {
    case 'color':
    case 'colorChrome':
    case 'colorChromeBlue':
      return !isMonochrome(settings.filmSimulation);
    case 'monochromaticColor.warmCool':
    case 'monochromaticColor.magentaGreen':
      return acceptsMonochromaticColor(settings.filmSimulation);
    case 'grain.size':
      return settings.grain.strength !== 'off';
    case 'whiteBalance.kelvin':
      return settings.whiteBalance.mode === 'kelvin';
    default:
      return applies(settings, path);
  }
}

function readName(map: BankMap, file: Uint8Array, index: number): string {
  const start = map.base + map.step * index + map.name.offset;
  let name = '';
  for (const byte of file.subarray(start, start + map.name.maxLength)) {
    if (byte < 0x20 || byte > 0x7e) break;
    name += String.fromCharCode(byte);
  }
  return name;
}
