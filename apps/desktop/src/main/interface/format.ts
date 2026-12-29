import { createHash } from 'node:crypto';
import { INTERFACE_FOR } from '../../shared/api';

/*
 * The FUREZ interface as it lies on a card: three files in the root. FUREZ.BIN starts with four little-endian words:
 * "FUZ1", the length of what follows the head, a rotating sum over it, and (since 1.1.6) the version. The camera
 * checks the same sum at every start.
 */

/** The files of a package, in the order they are written: the one the camera starts from comes last. */
export const PACKAGE_FILES = ['FUREZ.BIN', 'FUJIMOD.BIN', 'marble_init.bin'] as const;
export type PackageFile = (typeof PACKAGE_FILES)[number];
/** The only names this app ever writes on a card. `ffboot.bin` belongs to the large card and is left alone. */
export const OWN_FILES: readonly string[] = [...PACKAGE_FILES, 'ffboot.bin'];

export const CAMERA_MODEL = INTERFACE_FOR.model;
export const CAMERA_FIRMWARE = INTERFACE_FOR.firmware;
/** From this version on the loader also reads exFAT, as the camera formats cards over 32 GB. */
const EXFAT_SINCE = '1.1.6';

const MAGIC = 0x315a5546;
const HEAD = 16;
/** What the camera reserves for it. */
const MAX_BODY = 0x1fff0;
/** Versions before 1.1.6 carry no version word; their sums tell them apart. */
const EARLIER: Readonly<Record<number, string>> = {
  0x686083fb: '1.1.1',
  0xa5f08594: '1.1.3',
  0x55f21d62: '1.1.5',
};

const VERSION = /^(\d{1,2})\.(\d{1,2})\.(\d{1,2})$/;

export function isVersion(text: string): boolean {
  return VERSION.test(text);
}

/** Negative when `a` is older than `b`. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function readsExfat(version: string): boolean {
  return compareVersions(version, EXFAT_SINCE) >= 0;
}

/** The version of a whole and undamaged FUREZ.BIN; undefined when it is neither, "" when it does not tell. */
export function interfaceVersion(bytes: Uint8Array): string | undefined {
  if (bytes.length <= HEAD || bytes.length % 4 !== 0) return undefined;
  const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const body = words.getUint32(4, true);
  if (words.getUint32(0, true) !== MAGIC || body > MAX_BODY || body + HEAD !== bytes.length) return undefined;
  let sum = 0;
  for (let offset = HEAD; offset < bytes.length; offset += 4)
    sum = (((sum >>> 1) | (sum << 31)) + words.getUint32(offset, true)) >>> 0;
  if (sum !== words.getUint32(8, true)) return undefined;
  const version = words.getUint32(12, true);
  if (version === 0) return EARLIER[sum] ?? '';
  return `${version >>> 16}.${(version >>> 8) & 0xff}.${version & 0xff}`;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A failure a person can act on; the message is what the window shows. */
export class InterfaceError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}
