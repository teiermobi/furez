import { inflateRawSync } from 'node:zlib';

/*
 * Reads a small ZIP that is already in memory. Names from the archive are only compared, never used as a path, and
 * every size is limited, so an archive from the net can neither write anywhere nor fill the memory.
 */

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRIES = 200;
const STORED = 0;
const DEFLATED = 8;

/** The files `wanted` says yes to, by name. Throws on anything that is not a plain, whole archive. */
export function readZip(
  archive: Uint8Array,
  wanted: (name: string) => boolean,
  maxFile: number,
): Map<string, Uint8Array> {
  const bytes = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== END) end--;
  if (end < 0) throw new Error('Not a ZIP archive');
  const entries = bytes.readUInt16LE(end + 10);
  if (entries > MAX_ENTRIES) throw new Error('Too many files in the archive');
  let at = bytes.readUInt32LE(end + 16);
  const files = new Map<string, Uint8Array>();
  for (let index = 0; index < entries; index++) {
    if (bytes.readUInt32LE(at) !== CENTRAL) throw new Error('Damaged archive');
    const method = bytes.readUInt16LE(at + 10);
    const packed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    if (!wanted(name)) continue;
    if (files.has(name)) throw new Error('File twice in the archive');
    if (size > maxFile || packed > maxFile) throw new Error('File in the archive is too large');
    if (bytes.readUInt32LE(local) !== LOCAL) throw new Error('Damaged archive');
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + packed);
    if (method !== STORED && method !== DEFLATED) throw new Error('Unknown compression in the archive');
    const plain = method === STORED ? data : inflateRawSync(data, { maxOutputLength: maxFile });
    if (data.length !== packed || plain.length !== size) throw new Error('Damaged archive');
    files.set(name, new Uint8Array(plain));
  }
  return files;
}
