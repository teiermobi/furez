/**
 * The camera's settings file (PTP object 0): pure byte tools. Mirrors fuji-bridge's SettingsFile.swift.
 * Structure (X-E5, 70,524 bytes): "FUJIFILM" at 0, model at 0x14, serial number at 0x34 (zgrimz
 * docs/01-transport.md), additive checksum at 0x120 (grawji, via vekaev/fuji-recipes, tested on fw 1.12). The camera
 * reads it as u32 LE: the sum of the bytes from 0xA8 without the checksum itself and without the clock and frame
 * counters (0xF6BC-0xF729), plus an amount that stays the same for one body (X-E5 fw 1.12, 21 of 21 files).
 */
export const SETTINGS_FILE = {
  magic: 'FUJIFILM',
  minimumLength: 0x40,
  modelOffset: 0x14,
  modelEnd: 0x34,
  serialOffset: 0x34,
  serialMaxLength: 0x20,
  checksumOffset: 0x120,
  checksumStart: 0xa8,
} as const;

const CHECKSUM_LENGTH = 4;

export function isSettingsFile(bytes: Uint8Array): boolean {
  if (bytes.length <= SETTINGS_FILE.minimumLength) return false;
  return ascii(bytes, 0, SETTINGS_FILE.magic.length) === SETTINGS_FILE.magic;
}

export function settingsFileModel(bytes: Uint8Array): string {
  return printable(bytes, SETTINGS_FILE.modelOffset, SETTINGS_FILE.modelEnd);
}

/** Identifies the owner's camera: never log, export or commit it. */
export function settingsFileSerial(bytes: Uint8Array): string {
  return printable(
    bytes,
    SETTINGS_FILE.serialOffset,
    SETTINGS_FILE.serialOffset + SETTINGS_FILE.serialMaxLength,
  );
}

/**
 * Whether a file that came over Bluetooth is from the same body as one that came over the cable. Over Bluetooth the
 * camera leaves out the last character of its number (X100VI and X-T50, zgrimz docs/13-bluetooth-backup.md).
 */
export function isSameBody(bluetooth: Uint8Array, usb: Uint8Array): boolean {
  const short = settingsFileSerial(bluetooth);
  const long = settingsFileSerial(usb);
  if (short.length === 0) return false;
  return short === long || (long.length === short.length + 1 && long.startsWith(short));
}

export function modelsMatch(a: string, b: string): boolean {
  const normalize = (model: string) =>
    model
      .toUpperCase()
      .replace('FUJIFILM', '')
      .replace(/[^A-Z0-9]/g, '');
  const left = normalize(a);
  return left.length > 0 && left === normalize(b);
}

export function readChecksum(bytes: Uint8Array, offset: number = SETTINGS_FILE.checksumOffset): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, CHECKSUM_LENGTH).getUint32(0, true);
}

/**
 * What the stored checksum has on top of the sum of the bytes it covers. The same for every file of one body, so two
 * files of a camera with the same rest are both whole.
 */
export function checksumRest(
  bytes: Uint8Array,
  excluded: readonly (readonly [number, number])[] = [],
  checksumOffset: number = SETTINGS_FILE.checksumOffset,
): number {
  let sum = 0;
  for (let offset = SETTINGS_FILE.checksumStart; offset < bytes.length; offset++) sum += bytes[offset] ?? 0;
  for (const [first, last] of [...excluded, [checksumOffset, checksumOffset + CHECKSUM_LENGTH - 1] as const])
    for (let offset = first; offset <= last; offset++) sum -= bytes[offset] ?? 0;
  return (readChecksum(bytes, checksumOffset) - sum) >>> 0;
}

export interface ByteEdit {
  offset: number;
  value: number;
}

/** A copy with `edits` applied and the checksum moved by the change in byte sum. */
export function applyEdits(
  bytes: Uint8Array,
  edits: readonly ByteEdit[],
  checksumOffset: number = SETTINGS_FILE.checksumOffset,
): Uint8Array {
  const copy = new Uint8Array(bytes);
  let delta = 0;
  for (const edit of edits) {
    if (edit.offset < 0 || edit.offset >= copy.length)
      throw new RangeError(`Offset ${edit.offset} außerhalb der Datei`);
    if (edit.offset >= checksumOffset && edit.offset < checksumOffset + CHECKSUM_LENGTH) {
      throw new RangeError(`Offset ${edit.offset} ist die Prüfsumme`);
    }
    if (!Number.isInteger(edit.value) || edit.value < 0 || edit.value > 0xff) {
      throw new RangeError(`Wert ${edit.value} passt nicht in ein Byte`);
    }
    delta += edit.value - (copy[edit.offset] ?? 0);
    copy[edit.offset] = edit.value;
  }
  const field = new DataView(copy.buffer, copy.byteOffset + checksumOffset, CHECKSUM_LENGTH);
  field.setUint32(0, field.getUint32(0, true) + delta, true);
  return copy;
}

/** Offsets where the two files differ (including a length difference). */
export function differingOffsets(a: Uint8Array, b: Uint8Array): number[] {
  const offsets: number[] = [];
  const length = Math.max(a.length, b.length);
  for (let offset = 0; offset < length; offset++) {
    if (a[offset] !== b[offset]) offsets.push(offset);
  }
  return offsets;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

function printable(bytes: Uint8Array, start: number, end: number): string {
  const field = bytes.subarray(start, Math.min(end, bytes.length));
  const stop = field.findIndex((byte) => byte < 0x20 || byte >= 0x7f);
  return ascii(field, 0, stop === -1 ? field.length : stop).trim();
}
