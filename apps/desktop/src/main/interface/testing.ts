import { sha256 } from './format';

/* Made-up packages and archives for the tests; nothing in them runs anywhere. */

/** A FUREZ.BIN with a right sum around `body` (a multiple of four bytes). */
export function furezFile(version: string, body: Uint8Array = new Uint8Array(64).fill(7)): Uint8Array {
  const file = new Uint8Array(16 + body.length);
  file.set(body, 16);
  const view = new DataView(file.buffer);
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number);
  let sum = 0;
  for (let offset = 16; offset < file.length; offset += 4)
    sum = (((sum >>> 1) | (sum << 31)) + view.getUint32(offset, true)) >>> 0;
  view.setUint32(0, 0x315a5546, true);
  view.setUint32(4, body.length, true);
  view.setUint32(8, sum, true);
  view.setUint32(12, (major << 16) | (minor << 8) | patch, true);
  return file;
}

/** The same file with a name behind the program, as the installer shows it since 1.1.10. */
export function namedFile(file: Uint8Array, name: string): Uint8Array {
  const named = new Uint8Array(file.length + 28);
  named.set(file);
  named.set(new TextEncoder().encode('NAME'), file.length);
  named.set(file.subarray(8, 12), file.length + 4);
  named.set(new TextEncoder().encode(name), file.length + 8);
  return named;
}

export function packageFiles(version: string): Map<string, Uint8Array> {
  return new Map([
    ['FUREZ.BIN', furezFile(version)],
    ['FUJIMOD.BIN', new TextEncoder().encode(`loader ${version}`)],
    ['marble_init.bin', new TextEncoder().encode(`start ${version}`)],
  ]);
}

/** A stored (uncompressed) zip archive. */
export function zipOf(entries: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const chunks: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, bytes] of entries) {
    const title = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(title.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(crc32(bytes), 16);
    central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(title.length, 28);
    central.writeUInt32LE(offset, 42);
    chunks.push(local, title, Buffer.from(bytes));
    directory.push(central, title);
    offset += 30 + title.length + bytes.length;
  }
  const middle = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.size, 8);
  end.writeUInt16LE(entries.size, 10);
  end.writeUInt32LE(middle.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, middle, end]));
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A release archive as the public ones are built. */
export function releaseArchive(version: string, files = packageFiles(version)): Uint8Array {
  const root = `furez-${version}-xe5-1.12/`;
  const sums = [...files].map(([name, bytes]) => `${sha256(bytes)}  2-install/${name}`).join('\n');
  return zipOf(
    new Map([
      ...[...files].map(([name, bytes]): [string, Uint8Array] => [`${root}2-install/${name}`, bytes]),
      [`${root}SHA256SUMS.txt`, new TextEncoder().encode(`${sums}\n`)],
    ]),
  );
}
