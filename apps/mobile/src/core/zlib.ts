import type { Compressor } from '@frs/application';
import { deflate, Inflate } from 'pako';

/** The level that reproduces the camera's own streams (header 78 9C). */
const CAMERA_LEVEL = 6;
const PIECE = 16 * 1024;

export const zlib: Compressor = {
  deflate: (bytes) => Promise.resolve(deflate(bytes, { level: CAMERA_LEVEL })),
  inflate: (bytes, limit) =>
    new Promise((resolve, reject) => {
      const out = new Uint8Array(Math.max(1, limit));
      let length = 0;
      const stream: Inflate & { ended?: boolean } = new Inflate({ chunkSize: PIECE });
      stream.onData = (piece) => {
        const data = piece as Uint8Array;
        // One byte more than allowed is already the wrong file.
        if (length + data.length <= limit) out.set(data, length);
        length += data.length;
      };
      stream.push(bytes, true);
      // `ended` stays false when the stream breaks off before its checksum.
      if (stream.err || !stream.ended) reject(new Error(stream.msg || 'zlib: incomplete'));
      else if (length > limit) reject(new Error('zlib: too long'));
      else resolve(out.slice(0, length));
    }),
};
