import { z } from 'zod';
import type { SettingsPath } from '../recipe/recipe';
import {
  dynamicRangePrioritySchema,
  dynamicRangeSchema,
  effectSchema,
  filmSimulationSchema,
  GRAIN_SIZES,
  whiteBalanceModeSchema,
  type RecipeSettings,
} from '../recipe/schema';
import type { ByteEdit } from './settings-file';

/**
 * How one recipe value is stored in the settings file: a table of codes, or a straight line. Shared by the maps of
 * FS1-FS3 and of C1-C7, which keep the same values in different places.
 */
export const codingSchema = z.object({
  size: z.union([z.literal(1), z.literal(2)]),
  /**
   * source: published and used by others; here: measured on this body; firmware: measured on the maker's own firmware
   * in the emulator; unverified: only likely, never written.
   */
  evidence: z.enum(['source', 'here', 'firmware', 'unverified']),
  decode: z.union([
    z.object({ labels: z.record(z.string(), z.string()) }),
    /** Numbers that follow no line, by raw value. */
    z.object({ numbers: z.record(z.string(), z.number()) }),
    z.object({
      linear: z.object({ scale: z.number(), offset: z.number() }),
      /** Raw values beside the line, such as 0 in a slot that was never set. Read, but never written. */
      also: z.record(z.string(), z.number()).optional(),
    }),
  ]),
});
export type CodedField = z.infer<typeof codingSchema>;

/** Which recipe field each map key holds. Keys missing here are ignored (a newer map may know more). */
export const FIELD_PATHS: Readonly<Record<string, SettingsPath>> = {
  filmSimulation: 'filmSimulation',
  whiteBalance: 'whiteBalance.mode',
  whiteBalanceKelvin: 'whiteBalance.kelvin',
  whiteBalanceShiftRed: 'whiteBalance.shiftRed',
  whiteBalanceShiftBlue: 'whiteBalance.shiftBlue',
  dynamicRange: 'dynamicRange',
  dynamicRangePriority: 'dynamicRangePriority',
  noiseReduction: 'noiseReduction',
  clarity: 'clarity',
  color: 'color',
  sharpness: 'sharpness',
  highlight: 'highlight',
  shadow: 'shadow',
  colorChrome: 'colorChrome',
  colorChromeBlue: 'colorChromeBlue',
  grainStrength: 'grain.strength',
  grainSize: 'grain.size',
  monochromaticWarmCool: 'monochromaticColor.warmCool',
  monochromaticMagentaGreen: 'monochromaticColor.magentaGreen',
};

/** The little-endian value of `size` bytes at `offset`. */
export function readRaw(file: Uint8Array, offset: number, size: number): number {
  let raw = 0;
  for (let byte = 0; byte < size; byte++) raw |= (file[offset + byte] ?? 0) << (8 * byte);
  return raw;
}

/** The edits that put `raw` there, only for bytes that differ. */
export function rawEdits(file: Uint8Array, offset: number, size: number, raw: number): ByteEdit[] {
  return Array.from({ length: size }, (_, byte) => ({
    offset: offset + byte,
    value: (raw >> (8 * byte)) & 0xff,
  })).filter((edit) => file[edit.offset] !== edit.value);
}

export function decodeValue(field: CodedField, raw: number): string | number | undefined {
  if ('labels' in field.decode) return field.decode.labels[String(raw)];
  if ('numbers' in field.decode) return field.decode.numbers[String(raw)];
  return field.decode.also?.[String(raw)] ?? field.decode.linear.scale * raw + field.decode.linear.offset;
}

export function encodeValue(field: CodedField, value: string | number): number | undefined {
  const max = field.size === 1 ? 0xff : 0xffff;
  const codes =
    'labels' in field.decode
      ? field.decode.labels
      : 'numbers' in field.decode
        ? field.decode.numbers
        : undefined;
  if (codes) {
    const entry = Object.entries(codes).find(([, meaning]) => meaning === value);
    return entry ? Number(entry[0]) : undefined;
  }
  if (typeof value !== 'number' || !('linear' in field.decode)) return undefined;
  const exact = (value - field.decode.linear.offset) / field.decode.linear.scale;
  const raw = Math.round(exact);
  return Math.abs(exact - raw) < 1e-9 && raw >= 0 && raw <= max ? raw : undefined;
}

/** Writes a decoded value into the settings; returns a problem description if it does not fit the schema. */
export function assign(
  settings: RecipeSettings,
  path: SettingsPath,
  value: string | number,
): string | undefined {
  const asNumber = typeof value === 'number' ? value : Number.NaN;
  switch (path) {
    case 'filmSimulation': {
      const film = filmSimulationSchema.safeParse(value);
      if (!film.success) return 'unbekannte Filmsimulation';
      settings.filmSimulation = film.data;
      return undefined;
    }
    case 'whiteBalance.mode': {
      const mode = whiteBalanceModeSchema.safeParse(value);
      if (!mode.success) return 'unbekannter Weißabgleich';
      settings.whiteBalance.mode = mode.data;
      return undefined;
    }
    case 'dynamicRange': {
      const range = dynamicRangeSchema.safeParse(value);
      if (!range.success) return 'unbekannter Dynamikbereich';
      settings.dynamicRange = range.data;
      return undefined;
    }
    case 'colorChrome':
    case 'colorChromeBlue':
    case 'grain.strength': {
      const effect = effectSchema.safeParse(value);
      if (!effect.success) return 'unbekannte Stufe';
      if (path === 'grain.strength') settings.grain.strength = effect.data;
      else settings[path] = effect.data;
      return undefined;
    }
    case 'grain.size':
      if (value !== GRAIN_SIZES[0] && value !== GRAIN_SIZES[1]) return 'unbekannte Korngröße';
      settings.grain.size = value;
      return undefined;
    case 'whiteBalance.kelvin':
      settings.whiteBalance.kelvin = asNumber;
      return undefined;
    case 'whiteBalance.shiftRed':
      settings.whiteBalance.shiftRed = asNumber;
      return undefined;
    case 'whiteBalance.shiftBlue':
      settings.whiteBalance.shiftBlue = asNumber;
      return undefined;
    case 'monochromaticColor.warmCool':
      settings.monochromaticColor.warmCool = Math.trunc(asNumber);
      return Number.isInteger(asNumber) ? undefined : 'keine ganze Stufe';
    case 'monochromaticColor.magentaGreen':
      settings.monochromaticColor.magentaGreen = Math.trunc(asNumber);
      return Number.isInteger(asNumber) ? undefined : 'keine ganze Stufe';
    case 'dynamicRangePriority': {
      const priority = dynamicRangePrioritySchema.safeParse(value);
      if (!priority.success) return 'unbekannte D-Bereichs-Priorität';
      settings.dynamicRangePriority = priority.data;
      return undefined;
    }
    default:
      settings[path] = asNumber;
      return undefined;
  }
}
