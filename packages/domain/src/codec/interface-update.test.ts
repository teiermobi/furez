import { describe, expect, it } from 'vitest';
import { rotatingSum } from './interface-file';
import {
  arrivedBytes,
  hasArrived,
  missingParts,
  readUpdateAnswer,
  updatePart,
  updateQuestion,
  withoutUpdateAnswer,
  type UpdateAnswer,
} from './interface-update';
import { applyEdits, checksumRest, readChecksum } from './settings-file';

/*
 * The expected files come from the program that made the parts for the tests of the receiver in the emulator, from the
 * same made-up settings and the same made-up update.
 */
const START = 0xa8;
const ANSWER = START + 5896;

function settings(): Uint8Array {
  const file = Uint8Array.from({ length: 70_524 }, (_, at) => (at * 7 + (at >> 8) * 13) & 0xff);
  file.set(new TextEncoder().encode('FUJIFILM'), 0);
  file.fill(0, 0x14, 0x54);
  file.set(new TextEncoder().encode('X-E5'), 0x14);
  file.fill(0, ANSWER, ANSWER + 16);
  let sum = 0;
  for (let at = START; at < file.length; at++)
    if ((at < 0x120 || at > 0x123) && (at < START + 0xe968 || at >= START + 0xf6d4)) sum += file[at] ?? 0;
  new DataView(file.buffer).setUint32(0x120, sum, true);
  return file;
}
const update = Uint8Array.from({ length: 90_948 }, (_, at) => (at * 31 + (at >> 8) * 5) & 0xff);

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A settings file as a camera with the receiver hands it out. */
function answered(state: number, against: number, sum: number, arrived: number): Uint8Array {
  const answer = new DataView(new ArrayBuffer(16));
  answer.setUint32(0, 0x31415a46, true);
  answer.setUint32(4, (((state | against) << 24) | 0x010200) >>> 0, true);
  answer.setUint32(8, sum, true);
  answer.setUint32(12, arrived, true);
  return applyEdits(
    settings(),
    Array.from({ length: 16 }, (_, at) => ({ offset: ANSWER + at, value: answer.getUint8(at) })),
  );
}

describe('parts of an update', () => {
  it('are the ones the receiver was tested with', async () => {
    const base = settings();
    expect(await sha256(base)).toBe('07408161df52e92832d9f3fb39ba3e0cfec37f10e89dba953872a79979d97c44');
    expect(rotatingSum(update)).toBe(0xa649d43);
    expect(await sha256(updatePart(base, update, { at: 0, size: 65_536 }))).toBe(
      '8f0cdd4e96fe8c749b529fc153780c7823433c0666295e47be3ce9f6a4dbc2e2',
    );
    expect(await sha256(updatePart(base, update, { at: 65_536, size: 25_412 }))).toBe(
      '1ca6327ab25f3b44919799a71e557b19388c31e2bf225dd8a2a1465320413448',
    );
    expect(await sha256(updatePart(base, update, { at: 8192, size: 4096 }))).toBe(
      'd9d8cff32568d34adac5f70ef87353bb65d653ef1fc7e212c6352fa36adb6706',
    );
    expect(await sha256(updateQuestion(base))).toBe(
      '84dfe64aefbd8def43ff541692f3dd5ad63db97071d18954166b24b298b3de28',
    );
  });

  it('never have a sum that a camera would take for settings', () => {
    const base = settings();
    for (const file of [updateQuestion(base), updatePart(base, update, { at: 0, size: 4096 })]) {
      const right = readChecksum(base) - checksumRest(base, [[START + 0xe968, START + 0xf6d3]]);
      expect(right).toBeGreaterThan(0);
      expect(checksumRest(file, [[START + 0xe968, START + 0xf6d3]])).not.toBe(0);
    }
    expect(settings()).toEqual(base);
  });

  it('cannot be larger than a settings file, nor lie outside the update', () => {
    expect(() => updatePart(settings(), update, { at: 0, size: 81_920 })).toThrow(RangeError);
    expect(() => updatePart(settings(), update, { at: 90_112, size: 4096 })).toThrow(RangeError);
  });
});

describe('the answer', () => {
  it('is only there when the camera has the receiver and was asked', () => {
    expect(readUpdateAnswer(settings())).toBeUndefined();
    expect(readUpdateAnswer(new Uint8Array(100))).toBeUndefined();
  });

  it('says which version runs, what stands in the way and what has arrived', async () => {
    const file = answered(1, 0x20, rotatingSum(update), 0x7fffff);
    expect(await sha256(file)).toBe('889696b68733e08b28e9287344a2a5401c6ef05899f2fe87ec6ac64b0f92a978');
    expect(readUpdateAnswer(file)).toEqual({
      version: '1.2.0',
      state: 'offered',
      obstacles: ['noRoom'],
      sum: rotatingSum(update),
      arrived: 0x7fffff,
    });
    expect(readUpdateAnswer(answered(4, 0xd0, 0, 0))).toMatchObject({
      state: 'failed',
      obstacles: ['notInMemory', 'otherStart', 'damaged'],
    });
    const states = Array.from({ length: 8 }, (_, state) => readUpdateAnswer(answered(state, 0, 0, 0))?.state);
    expect(states).toEqual(['none', 'offered', 'writing', 'written', 'failed', 'later', 'written', 'none']);
  });

  it('is taken out again without a trace', () => {
    expect(withoutUpdateAnswer(answered(3, 0, 0xffffffff, 0xffffffff))).toEqual(settings());
    const untouched = settings();
    expect(withoutUpdateAnswer(untouched)).toBe(untouched);
  });
});

describe('what is still missing', () => {
  const answer = (arrived: number, sum = rotatingSum(update)): UpdateAnswer => ({
    version: '1.2.0',
    state: 'none',
    obstacles: [],
    sum,
    arrived,
  });

  it('goes block by block, side by side, up to the size that fits', () => {
    expect(missingParts(answer(0), update, 65_536)[0]).toEqual({ at: 0, size: 65_536 });
    expect(missingParts(answer(0xffff), update, 65_536)[0]).toEqual({ at: 65_536, size: 25_412 });
    expect(missingParts(answer(0x7ffff7), update, 65_536)[0]).toEqual({ at: 12_288, size: 4096 });
    expect(missingParts(answer(0x3fffff), update, 16_384)[0]).toEqual({ at: 90_112, size: 836 });
    expect(missingParts(answer(0x7fffff), update, 16_384)[0]).toBeUndefined();
  });

  it('is everything when the camera holds parts of another file', () => {
    expect(missingParts(answer(0x7fffff, 1), update, 16_384)[0]).toEqual({ at: 0, size: 16_384 });
    // Everything at once, with a gap that already arrived.
    expect(missingParts(answer(0x00000c), update, 65_536)).toEqual([
      { at: 0, size: 8192 },
      { at: 16_384, size: 65_536 },
      { at: 81_920, size: 9028 },
    ]);
    expect(arrivedBytes(answer(0x7fffff, 1), update)).toBe(0);
  });

  it('counts the last, short block with its own size', () => {
    expect(arrivedBytes(answer(0x400001), update)).toBe(4096 + 836);
    expect(arrivedBytes(answer(0x7fffff), update)).toBe(update.length);
    expect(hasArrived(answer(0x7fffff), update)).toBe(true);
    expect(hasArrived(answer(0x3fffff), update)).toBe(false);
  });

  it('works for the largest file with all 32 blocks', () => {
    const largest = new Uint8Array(131_072).fill(3);
    const sum = rotatingSum(largest);
    expect(hasArrived(answer(0xffffffff, sum), largest)).toBe(true);
    expect(missingParts(answer(0x7fffffff, sum), largest, 65_536)[0]).toEqual({ at: 126_976, size: 4096 });
  });
});
