/**
 * FUREZ.BIN, the camera interface as it lies on a card and as an app sends it. Little-endian words: "FUZ1", the length
 * of the program behind the head, a rotating sum over it, and (since 1.1.6) the version. Behind the program may follow a
 * name (since 1.1.10) and the second piece that the program asks for at the end of its code (since 1.2). The camera
 * checks the same sums at every start (camera/x-e5/install/flash.h).
 */
const MAGIC = 0x315a5546;
const PROGRAM_MAGIC = 0x44534d46;
const NAME_MAGIC = 0x454d414e;
const PIECE_MAGIC = 0x325a5546;
const HEAD = 16;
const NAME = 28;
/** Where the program names the length of its code, and how much lies before that code. */
const CODE_LENGTH = HEAD + 20;
const BEFORE_CODE = 0x38;
/** What the camera reserves for the whole file. */
export const LARGEST_INTERFACE = 128 * 1024;
/** Versions before 1.1.6 carry no version word; their sums tell them apart. */
const EARLIER: Readonly<Record<number, string>> = {
  0x686083fb: '1.1.1',
  0x2b38b4b7: '1.1.2',
  0xa5f08594: '1.1.3',
  0x6d644b45: '1.1.4',
  0x55f21d62: '1.1.5',
};
const VERSION = /^(\d{1,2})\.(\d{1,2})\.(\d{1,2})$/;

export interface InterfaceFile {
  /** "" when the file does not tell. */
  version: string;
  /** "" before 1.1.10. */
  name: string;
  /** It is the kind of program that the start in the camera's memory runs. */
  forFlash: boolean;
}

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

/** 0x010201 is 1.2.1. */
export function versionText(word: number): string {
  return `${(word >>> 16) & 0xff}.${(word >>> 8) & 0xff}.${word & 0xff}`;
}

/** The sum the camera forms over whole words: turned right by one bit before each is added. */
export function rotatingSum(bytes: Uint8Array): number {
  const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let offset = 0; offset + 4 <= bytes.length; offset += 4)
    sum = (((sum >>> 1) | (sum << 31)) + words.getUint32(offset, true)) >>> 0;
  return sum;
}

/** Undefined for anything that is not a whole and undamaged FUREZ.BIN. */
export function readInterfaceFile(bytes: Uint8Array): InterfaceFile | undefined {
  if (bytes.length <= HEAD || bytes.length > LARGEST_INTERFACE || bytes.length % 4 !== 0) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (offset: number): number =>
    offset + 4 <= bytes.length ? view.getUint32(offset, true) : Number.NaN;
  const body = word(4);
  const sum = word(8);
  let end = HEAD + body;
  if (word(0) !== MAGIC || body === 0 || body % 4 !== 0 || end > bytes.length) return undefined;
  if (rotatingSum(bytes.subarray(HEAD, end)) !== sum) return undefined;
  const piece = wantedPiece(word, body);
  let name = '';
  if (word(end) === NAME_MAGIC && word(end + 4) === sum && end + NAME <= bytes.length) {
    name = String.fromCharCode(...bytes.subarray(end + 8, end + NAME)).replace(/\0.*$/s, '');
    end += NAME;
  }
  if (piece !== undefined) {
    for (let offset = 0; offset < HEAD; offset += 4)
      if (word(end + offset) !== word(piece + offset)) return undefined;
    const from = end + HEAD;
    end = from + word(piece + 4);
    if (end > bytes.length || rotatingSum(bytes.subarray(from, end)) !== word(piece + 8)) return undefined;
  }
  if (end !== bytes.length) return undefined;
  const version = word(12);
  return {
    version: version === 0 ? (EARLIER[sum] ?? '') : versionText(version),
    name,
    forFlash: word(HEAD) === PROGRAM_MAGIC,
  };
}

/** Where the program says which second piece belongs to it; undefined when it needs none. */
function wantedPiece(word: (offset: number) => number, body: number): number | undefined {
  const code = word(CODE_LENGTH);
  if (body < 0x58 || code < 16 || code > body - 0x48 || code % 4 !== 0) return undefined;
  const at = HEAD + BEFORE_CODE + code;
  return word(at) === PIECE_MAGIC ? at : undefined;
}

export interface MadeUpInterface {
  version: string;
  /** Left out before 1.1.10. */
  name?: string;
  /** Bytes of the program, a multiple of four. */
  program?: number;
  /** Bytes of the second piece, a multiple of four; the program asks for none without it. */
  piece?: number;
}

/** A made-up file with every sum right, for the simulated camera and for tests. Nothing in it runs anywhere. */
export function madeUpInterface({ version, name, program = 256, piece }: MadeUpInterface): Uint8Array {
  const filled = (length: number, seed: number): Uint8Array =>
    Uint8Array.from({ length }, (_, index) => (index * 31 + (index >> 8) * seed + seed) & 0xff);
  const words = (...values: number[]): Uint8Array => {
    const bytes = new Uint8Array(values.length * 4);
    values.forEach((value, index) => {
      new DataView(bytes.buffer).setUint32(index * 4, value, true);
    });
    return bytes;
  };
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number);
  const number = (major << 16) | (minor << 8) | patch;
  const body = filled(program, 7 + number);
  body.set(words(PROGRAM_MAGIC), 0);
  const second = piece === undefined ? undefined : filled(piece, 11 + number);
  const pieceHead = second && words(PIECE_MAGIC, second.length, rotatingSum(second), 0);
  // Without a second piece the program names no length of its code.
  const code = pieceHead ? program - BEFORE_CODE - HEAD : 0;
  body.set(words(code), CODE_LENGTH - HEAD);
  if (pieceHead) body.set(pieceHead, BEFORE_CODE + code);
  const sum = rotatingSum(body);
  const title = new Uint8Array(name === undefined ? 0 : NAME);
  if (name !== undefined) {
    title.set(words(NAME_MAGIC, sum));
    title.set(new TextEncoder().encode(name).subarray(0, NAME - 8), 8);
  }
  const parts = [words(MAGIC, program, sum, number), body, title, pieceHead, second].filter(
    (part) => part !== undefined,
  );
  const file = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}
