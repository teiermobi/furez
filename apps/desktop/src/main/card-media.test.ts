import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cardVolumes, FolderMedia } from './card-media';

const run = promisify(execFile);
const SAMPLE = fileURLToPath(new URL('../renderer/assets/sample-street.jpg', import.meta.url));
const RAF_HEADER = 0x100;

/** A RAF in shape only: magic, then the embedded JPEG's offset and length at 84 and 88 (big-endian). */
function fakeRaf(jpeg: Uint8Array): Uint8Array {
  const raf = new Uint8Array(RAF_HEADER + jpeg.length);
  raf.set(new TextEncoder().encode('FUJIFILMCCD-RAW 0201FF393501X-E5'));
  const view = new DataView(raf.buffer);
  view.setUint32(84, RAF_HEADER, false);
  view.setUint32(88, jpeg.length, false);
  raf.set(jpeg, RAF_HEADER);
  return raf;
}

async function pixels(jpeg: Uint8Array, folder: string): Promise<number> {
  const file = path.join(folder, 'pruefen.jpg');
  await writeFile(file, jpeg);
  const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
  const size = (name: string): number => Number(new RegExp(`${name}: (\\d+)`).exec(stdout)?.[1] ?? 0);
  return Math.max(size('pixelWidth'), size('pixelHeight'));
}

describe('cardVolumes', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'furez-volumes-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('finds the volumes with a DCIM folder, and not the start-up disk', async () => {
    await mkdir(path.join(root, 'Untitled', 'DCIM'), { recursive: true });
    await mkdir(path.join(root, 'Backup', 'Dokumente'), { recursive: true });
    await mkdir(path.join(root, '.versteckt', 'DCIM'), { recursive: true });
    await writeFile(path.join(root, 'Datei'), '');
    await symlink('/', path.join(root, 'Macintosh HD'));
    expect(await cardVolumes(root)).toEqual([{ root: path.join(root, 'Untitled'), name: 'Untitled' }]);
    expect(await cardVolumes(path.join(root, 'gibt-es-nicht'))).toEqual([]);
  });
});

describe('FolderMedia', () => {
  let root: string;
  let card: string;
  let jpeg: Uint8Array;
  let media: FolderMedia;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'furez-karte-test-'));
    card = path.join(root, 'Untitled');
    const folder = path.join(card, 'DCIM', '100_FUJI');
    await mkdir(folder, { recursive: true });
    await mkdir(path.join(card, 'DCIM', '.Trashes'));
    jpeg = new Uint8Array(await readFile(SAMPLE));
    await writeFile(path.join(folder, 'DSCF0001.JPG'), jpeg);
    await writeFile(path.join(folder, 'DSCF0001.RAF'), fakeRaf(jpeg));
    await writeFile(path.join(folder, '._DSCF0001.JPG'), 'Finder');
    await writeFile(path.join(folder, 'NOTIZ.TXT'), 'kein Foto');
    media = new FolderMedia(card);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const listed = async () => {
    const result = await media.list();
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  };

  it('lists photos and films only, each with a handle that stays', async () => {
    const files = await listed();
    expect(files.map((file) => [file.name, file.raw]).sort()).toEqual([
      ['DSCF0001.JPG', false],
      ['DSCF0001.RAF', true],
    ]);
    const jpg = files.find((file) => file.name === 'DSCF0001.JPG');
    expect(jpg?.size).toBe(jpeg.length);
    expect(Number.isNaN(Date.parse(jpg?.created ?? ''))).toBe(false);
    expect((await listed()).map((file) => file.handle)).toEqual(files.map((file) => file.handle));
  });

  it('reads parts of a file', async () => {
    const jpg = (await listed()).find((file) => file.name === 'DSCF0001.JPG');
    if (!jpg) throw new Error('kein JPEG');
    const part = await media.read(jpg.handle, 0, 4);
    expect(part.ok && [...part.value]).toEqual([...jpeg.subarray(0, 4)]);
    const tail = await media.read(jpg.handle, jpeg.length - 2, 100);
    expect(tail.ok && tail.value.length).toBe(2);
  });

  // The thumbnails come from sips, which only macOS has.
  it.skipIf(process.platform !== 'darwin')(
    'makes small thumbnails, from the JPEG inside a RAF too',
    async () => {
      for (const file of await listed()) {
        const thumb = await media.thumbnail(file.handle, 160);
        if (!thumb.ok) throw new Error(thumb.error.message);
        expect([thumb.value[0], thumb.value[1]]).toEqual([0xff, 0xd8]);
        expect(await pixels(thumb.value, root)).toBe(160);
      }
    },
  );

  it('copies without replacing a file that is there', async () => {
    const jpg = (await listed()).find((file) => file.name === 'DSCF0001.JPG');
    if (!jpg) throw new Error('kein JPEG');
    const target = path.join(root, 'Bilder');
    await mkdir(target);
    expect(await media.download(jpg.handle, target, 'DSCF0001.JPG')).toEqual({
      ok: true,
      value: 'DSCF0001.JPG',
    });
    expect(new Uint8Array(await readFile(path.join(target, 'DSCF0001.JPG')))).toEqual(jpeg);
    await writeFile(path.join(target, 'ANDERES.JPG'), 'ein anderes Bild');
    expect((await media.download(jpg.handle, target, 'ANDERES.JPG')).ok).toBe(false);
    expect(await readFile(path.join(target, 'ANDERES.JPG'), 'utf8')).toBe('ein anderes Bild');
  });

  it('says the card is gone when it was taken out, so reading stops', async () => {
    const [file] = await listed();
    if (!file) throw new Error('keine Datei');
    await rm(path.join(card, 'DCIM'), { recursive: true });
    const list = await media.list();
    expect(!list.ok && list.error.kind).toBe('MEDIA_UNAVAILABLE');
    const read = await media.read(file.handle, 0, 4);
    expect(!read.ok && read.error.kind).toBe('MEDIA_UNAVAILABLE');
    const unknown = await media.read(9999, 0, 4);
    expect(!unknown.ok && unknown.error.kind).toBe('MEDIA_NOT_FOUND');
  });
});
