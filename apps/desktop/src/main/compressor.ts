import { promisify } from 'node:util';
import { deflate, inflate } from 'node:zlib';
import type { Compressor } from '@frs/application';

/** The level that reproduces the camera's own streams byte for byte (header 78 9C). */
const CAMERA_LEVEL = 6;

export const zlib: Compressor = {
  deflate: async (bytes) => new Uint8Array(await promisify(deflate)(bytes, { level: CAMERA_LEVEL })),
  inflate: async (bytes, limit) =>
    new Uint8Array(await promisify(inflate)(bytes, { maxOutputLength: Math.max(1, limit) })),
};
