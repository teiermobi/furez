import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { INTERFACE_FOR, PACKAGE_FILES, type InflateRaw } from '@frs/application';
import { compareVersions } from '@frs/domain';

/*
 * The FUREZ interface as it lies on a card: the three files of a package in the root (packages/application,
 * interface-release.ts), and what they are called there.
 */

/** The only names this app ever writes on a card. `ffboot.bin` belongs to the large card and is left alone. */
export const OWN_FILES: readonly string[] = [...PACKAGE_FILES, 'ffboot.bin'];

export const CAMERA_MODEL = INTERFACE_FOR.model;
export const CAMERA_FIRMWARE = INTERFACE_FOR.firmware;
/** From this version on the loader also reads exFAT, as the camera formats cards over 32 GB. */
const EXFAT_SINCE = '1.1.6';

export function readsExfat(version: string): boolean {
  return compareVersions(version, EXFAT_SINCE) >= 0;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export const inflateRaw: InflateRaw = (bytes, limit) =>
  new Uint8Array(inflateRawSync(bytes, { maxOutputLength: limit }));
