import { LARGEST_INTERFACE, rotatingSum, versionText } from './interface-file';
import { applyEdits, SETTINGS_FILE } from './settings-file';

/**
 * How a new FUREZ gets to the camera without a card (camera/x-e5/receive.c). The camera takes only one kind of file from
 * outside, its own settings. So FUREZ.BIN is cut into parts, and each travels as a settings file whose sum is wrong on
 * purpose: a camera without the receiver refuses it, and one with it refuses it too, but keeps the part. Whether a part
 * has arrived stands in the next backup and nowhere else. The camera's memory is written only when the photographer
 * presses MENU/OK.
 */
/** The first version that takes the next one without a card. */
export const FIRST_RECEIVER = '1.2.0';

/** The first version whose camera takes pieces over Bluetooth that are twice as large as Fujifilm's. */
export const FIRST_WITH_LARGE_PIECES = '1.2.4';

const PART_MARK = 0x31505a46;
const ANSWER_MARK = 0x31415a46;
/** What lies before the settings themselves, and what of them the camera's sum covers. */
const START = SETTINGS_FILE.checksumStart;
const SUMMED = [
  [0, 0xe968],
  [0xf6d4, 0x112d4],
] as const;
const PART_HEAD = 256;
const ANSWER_AT = START + 5896;
const ANSWER_LENGTH = 16;
/** The camera counts what has arrived in blocks of this size. */
export const UPDATE_BLOCK = 4096;

/** offered: the page is open on the camera. later: put away there, until the app asks again. written: from the next start. */
export type UpdateState = 'none' | 'offered' | 'writing' | 'written' | 'failed' | 'later';
/** By the number the camera gives. */
const STATES: readonly UpdateState[] = [
  'none',
  'offered',
  'writing',
  'written',
  'failed',
  'later',
  // Written, and its page closed on the camera.
  'written',
];

/** What speaks against an update on this camera. */
export type UpdateObstacle = 'notInMemory' | 'noRoom' | 'otherStart' | 'damaged';
const OBSTACLES: readonly (readonly [bit: number, obstacle: UpdateObstacle])[] = [
  [0x10, 'notInMemory'],
  [0x20, 'noRoom'],
  [0x40, 'otherStart'],
  [0x80, 'damaged'],
];

export interface UpdateAnswer {
  /** Of the interface that runs on the camera. */
  version: string;
  state: UpdateState;
  obstacles: UpdateObstacle[];
  /** The sum of the file whose parts the camera holds, 0 for none. */
  sum: number;
  /** One bit for each block of that file. */
  arrived: number;
}

export interface UpdatePart {
  at: number;
  size: number;
}

/** What a camera with the receiver put into a backup, once an app has asked. */
export function readUpdateAnswer(file: Uint8Array): UpdateAnswer | undefined {
  if (file.length < ANSWER_AT + ANSWER_LENGTH) return undefined;
  const view = new DataView(file.buffer, file.byteOffset + ANSWER_AT, ANSWER_LENGTH);
  if (view.getUint32(0, true) !== ANSWER_MARK) return undefined;
  const word = view.getUint32(4, true);
  return {
    version: versionText(word),
    state: STATES[(word >>> 24) & 7] ?? 'none',
    obstacles: OBSTACLES.filter(([bit]) => ((word >>> 24) & bit) !== 0).map(([, obstacle]) => obstacle),
    sum: view.getUint32(8, true),
    arrived: view.getUint32(12, true),
  };
}

/** The settings as they are without the answer: what is kept, compared and sent back never holds one. */
export function withoutUpdateAnswer(file: Uint8Array): Uint8Array {
  if (!readUpdateAnswer(file)) return file;
  return applyEdits(
    file,
    Array.from({ length: ANSWER_LENGTH }, (_, index) => ({ offset: ANSWER_AT + index, value: 0 })),
  );
}

/**
 * Asks the camera to answer in its next backup. A page that was put off there opens again; with `about` only if it is
 * the one for that file.
 */
export function updateQuestion(settings: Uint8Array, about: Uint8Array = new Uint8Array(0)): Uint8Array {
  return dressed(settings, about, { at: 0, size: 0 });
}

/** One part of FUREZ.BIN in the clothes of `settings`, a file the camera has just sent. */
export function updatePart(settings: Uint8Array, update: Uint8Array, part: UpdatePart): Uint8Array {
  return dressed(settings, update, part);
}

/** Whether the camera holds all of `update`. */
export function hasArrived(answer: UpdateAnswer, update: Uint8Array): boolean {
  return missingBlocks(answer, update).length === 0;
}

/** How many bytes of `update` the camera holds. */
export function arrivedBytes(answer: UpdateAnswer, update: Uint8Array): number {
  const blocks = missingBlocks(answer, update);
  return update.length - blocks.reduce((sum, block) => sum + blockSize(block, update), 0);
}

/** All that is missing, in parts of at most `largest` bytes that each lie in one piece. */
export function missingParts(answer: UpdateAnswer, update: Uint8Array, largest: number): UpdatePart[] {
  const parts: UpdatePart[] = [];
  for (const block of missingBlocks(answer, update)) {
    const [at, size, last] = [block * UPDATE_BLOCK, blockSize(block, update), parts.at(-1)];
    if (last && last.at + last.size === at && last.size + size <= largest) last.size += size;
    else parts.push({ at, size });
  }
  return parts;
}

function missingBlocks({ sum, arrived }: UpdateAnswer, update: Uint8Array): number[] {
  const held = sum === rotatingSum(update) ? arrived : 0;
  const blocks = Array.from({ length: Math.ceil(update.length / UPDATE_BLOCK) }, (_, block) => block);
  return blocks.filter((block) => ((held >>> block) & 1) === 0);
}

function blockSize(block: number, update: Uint8Array): number {
  return Math.min(UPDATE_BLOCK, update.length - block * UPDATE_BLOCK);
}

function dressed(settings: Uint8Array, update: Uint8Array, { at, size }: UpdatePart): Uint8Array {
  const bytes = update.subarray(at, at + size);
  if (
    update.length > LARGEST_INTERFACE ||
    bytes.length !== size ||
    START + PART_HEAD + size > settings.length
  )
    throw new RangeError(`Teil mit ${size} Bytes ab ${at} passt nicht in ${settings.length} Bytes`);
  const file = settings.slice();
  file.fill(0, START, START + PART_HEAD);
  file.set(bytes, START + PART_HEAD);
  const view = new DataView(file.buffer);
  // The second word stays 0: any start in the camera's memory will do.
  const head = [PART_MARK, 0, update.length, rotatingSum(update), at, size, rotatingSum(bytes)];
  head.forEach((word, index) => {
    view.setUint32(START + index * 4, word, true);
  });
  // The very opposite of the right sum, so no camera ever takes this for settings.
  view.setUint32(SETTINGS_FILE.checksumOffset, ~settingsSum(file) >>> 0, true);
  return file;
}

/** The sum the camera forms over a settings file, with its own place counted as 0. */
function settingsSum(file: Uint8Array): number {
  let sum = 0;
  for (const [from, to] of SUMMED)
    for (let offset = START + from; offset < Math.min(START + to, file.length); offset++)
      if (offset < SETTINGS_FILE.checksumOffset || offset >= SETTINGS_FILE.checksumOffset + 4)
        sum += file[offset] ?? 0;
  return sum >>> 0;
}
