import { mkdtemp, readdir, rm, stat, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BluetoothTrust, CameraBackup } from '@frs/application';
import { zlib } from './compressor';
import { FileBackupStore, FileBluetoothMemory } from './stores';

const usb: CameraBackup = {
  id: '00000000-0000-4000-8000-000000000001',
  createdAt: '2026-12-01T10:00:00.000Z',
  reason: 'Von Hand',
  camera: { model: 'X-E5', firmware: '1.12', serialMasked: '•••• TEST', serialHash: 'a'.repeat(64) },
  settingsFile: Uint8Array.from({ length: 512 }, (_, index) => index % 7),
  slots: [],
};

const wireless: CameraBackup = {
  ...usb,
  id: '00000000-0000-4000-8000-000000000002',
  createdAt: '2026-12-02T10:00:00.000Z',
  transport: 'bluetooth',
  wire: Uint8Array.of(0x78, 0x9c, 1, 2, 3),
};

describe('files on disk', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'furez-stores-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('gives a backup over USB back as it was, without a second file', async () => {
    const store = new FileBackupStore(folder);
    await store.save(usb);
    expect(await store.load(usb.id)).toEqual(usb);
    expect((await readdir(folder)).sort()).toEqual([`${usb.id}.dat`, `${usb.id}.json`]);
  });

  it('keeps the very bytes the camera sent over Bluetooth', async () => {
    const store = new FileBackupStore(folder);
    await store.save(wireless);
    expect(await store.load(wireless.id)).toEqual(wireless);
  });

  it('lists the newest first, says how each came, and carries no camera bytes', async () => {
    const store = new FileBackupStore(folder);
    await store.save(usb);
    await store.save(wireless);
    const list = await store.list();
    expect(list.map((entry) => [entry.id, entry.transport, entry.size])).toEqual([
      [wireless.id, 'bluetooth', 512],
      [usb.id, undefined, 512],
    ]);
    expect(list.some((entry) => 'wire' in entry || 'settingsFile' in entry)).toBe(false);
  });

  it('refuses a Bluetooth backup whose sent bytes are gone', async () => {
    const store = new FileBackupStore(folder);
    await store.save(wireless);
    await unlink(path.join(folder, `${wireless.id}.wire`));
    await expect(store.load(wireless.id)).rejects.toThrow();
  });

  it('writes files with the serial number for this user only', async () => {
    await new FileBackupStore(folder).save(wireless);
    for (const name of await readdir(folder)) {
      expect((await stat(path.join(folder, name))).mode & 0o777).toBe(0o600);
    }
  });

  it('remembers which bodies passed the trial', async () => {
    const memory = new FileBluetoothMemory(path.join(folder, 'bluetooth.json'));
    expect(await memory.get()).toEqual([]);
    const entry: BluetoothTrust = {
      serialHash: 'b'.repeat(64),
      firmware: '1.12',
      stage: 'returned',
      backupId: wireless.id,
      at: wireless.createdAt,
      live: [3, 9],
    };
    await memory.set([entry]);
    expect(await memory.get()).toEqual([entry]);
  });
});

describe('zlib', () => {
  const data = Uint8Array.from({ length: 4096 }, (_, index) => (index * 31) % 251);

  it('packs with the header the camera uses and unpacks to the same bytes', async () => {
    const packed = await zlib.deflate(data);
    expect([...packed.slice(0, 2)]).toEqual([0x78, 0x9c]);
    expect(await zlib.inflate(packed, data.length)).toEqual(data);
  });

  it('stops when a stream grows beyond the size expected', async () => {
    await expect(zlib.inflate(await zlib.deflate(data), data.length - 1)).rejects.toThrow();
  });

  it('refuses a stream that was cut off', async () => {
    const packed = await zlib.deflate(data);
    await expect(zlib.inflate(packed.slice(0, -10), data.length)).rejects.toThrow();
  });
});
