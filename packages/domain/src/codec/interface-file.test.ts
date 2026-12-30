import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  isVersion,
  LARGEST_INTERFACE,
  madeUpInterface,
  readInterfaceFile,
  rotatingSum,
} from './interface-file';

describe('FUREZ.BIN', () => {
  it('tells its version and name, with and without a second piece', () => {
    expect(readInterfaceFile(madeUpInterface({ version: '1.1.6' }))).toEqual({
      version: '1.1.6',
      name: '',
      forFlash: true,
    });
    expect(readInterfaceFile(madeUpInterface({ version: '1.1.12', name: 'FUREZ' }))).toMatchObject({
      version: '1.1.12',
      name: 'FUREZ',
    });
    const large = madeUpInterface({ version: '1.2.1', name: 'FUREZ', program: 24_000, piece: 66_000 });
    expect(readInterfaceFile(large)).toMatchObject({ version: '1.2.1', name: 'FUREZ' });
    expect(readInterfaceFile(madeUpInterface({ version: '1.2.1', piece: 400 }))).toMatchObject({ name: '' });
  });

  it('is refused with any byte changed, cut or added', () => {
    const file = madeUpInterface({ version: '1.2.1', name: 'FUREZ', piece: 400 });
    // The version, the letters of the name and the last word of a piece's head are in no sum.
    const program = 16 + 256;
    const free = (at: number): boolean => (at >= 12 && at < 16) || (at >= program + 8 && at < program + 28);
    for (let at = 0; at < file.length; at += 1) {
      if (free(at)) continue;
      const changed = file.slice();
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(readInterfaceFile(changed), `byte ${at}`).toBeUndefined();
    }
    expect(readInterfaceFile(file.subarray(0, -4))).toBeUndefined();
    expect(readInterfaceFile(file.subarray(0, -1))).toBeUndefined();
    expect(readInterfaceFile(Uint8Array.from([...file, 0, 0, 0, 0]))).toBeUndefined();
    expect(readInterfaceFile(new Uint8Array(0))).toBeUndefined();
    expect(readInterfaceFile(new Uint8Array(LARGEST_INTERFACE + 4))).toBeUndefined();
  });

  it('tells when it does not know its version, or is not for the camera’s memory', () => {
    const silent = madeUpInterface({ version: '0.0.0' });
    expect(readInterfaceFile(silent)?.version).toBe('');
    const other = madeUpInterface({ version: '1.2.0' });
    other[16] = 0;
    new DataView(other.buffer).setUint32(8, rotatingSum(other.subarray(16)), true);
    expect(readInterfaceFile(other)).toMatchObject({ forFlash: false });
  });

  it('reads a file that lies in the middle of another buffer', () => {
    const file = madeUpInterface({ version: '1.2.0', name: 'FUREZ', piece: 64 });
    const around = new Uint8Array(file.length + 7);
    around.set(file, 5);
    expect(readInterfaceFile(around.subarray(5, 5 + file.length))?.version).toBe('1.2.0');
  });
});

describe('versions', () => {
  it('compares numbers, not letters', () => {
    expect(compareVersions('1.1.12', '1.1.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.1.12')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.2.0')).toBe(0);
    expect(isVersion('1.2.0')).toBe(true);
    expect(isVersion('1.2')).toBe(false);
  });
});
