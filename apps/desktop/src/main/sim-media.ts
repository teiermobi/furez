import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { nativeImage } from 'electron';
import { err, ok, type Recipe, type RecipeSettings, type Result } from '@frs/domain';
import { cameraError, type CameraError, type CameraFile, type MediaPort } from '@frs/application';
import type { ShotFacts } from '../shared/api';

/*
 * The simulator's card: the app's three sample photos taken again and again over a few days, every other one also
 * as a RAW. The RAWs are stand-ins built like a Fujifilm RAF (header, then the embedded JPEG), so the code that
 * finds a RAF's preview runs on them too; no program can develop them.
 */

const SHOTS = 18;
const DAY_MS = 86_400_000;
const RAF_HEADER = 0x100;

interface Entry {
  file: CameraFile;
  bytes: () => Promise<Uint8Array>;
}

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

const DEMO_LENSES = ['XF23mmF2.8 R WR', 'XF35mmF1.4 R', 'XF16mmF2.8 R WR'];
const DEMO_EXPOSURES = ['1/250 s', '1/125 s', '1/1000 s', '1/60 s'];
const DEMO_APERTURES = ['f/2,8', 'f/5,6', 'f/8', 'f/1,4'];
const DEMO_ISOS = ['ISO 125', 'ISO 400', 'ISO 800', 'ISO 3200'];

/**
 * What a sample shot stands for on the simulated card, by its place in the list: the very recipe of a library
 * entry, one a step away from it, a look the library does not have, and now and then a photo without any.
 */
export function demoLook(
  index: number,
  recipes: readonly Recipe[],
): { facts: ShotFacts; look?: { settings: RecipeSettings; advice: Recipe['advice']; camera: string } } {
  const lens = DEMO_LENSES[index % DEMO_LENSES.length] ?? '';
  const facts: ShotFacts = {
    exposure: DEMO_EXPOSURES[index % DEMO_EXPOSURES.length] ?? '1/250 s',
    aperture: DEMO_APERTURES[(index + 1) % DEMO_APERTURES.length] ?? 'f/2,8',
    iso: DEMO_ISOS[(index + 2) % DEMO_ISOS.length] ?? 'ISO 400',
    focal: `${/(\d+)mm/.exec(lens)?.[1] ?? '23'} mm`,
    lens,
    camera: 'X-E5',
    ...(index % 4 === 1 ? { compensation: '−⅓ EV' } : {}),
  };
  const recipe = recipes.length > 0 ? recipes[Math.floor(index / 3) % recipes.length] : undefined;
  if (!recipe || index % 6 === 5) return { facts };
  const settings = structuredClone(recipe.settings);
  if (index % 3 === 1) settings.sharpness = settings.sharpness >= 4 ? 3 : settings.sharpness + 1;
  if (index % 3 === 2) {
    settings.filmSimulation = settings.filmSimulation === 'eterna' ? 'classicChrome' : 'eterna';
    settings.highlight = -1;
    settings.shadow = 1;
  }
  return { facts, look: { settings, advice: recipe.advice, camera: 'X-E5' } };
}

export class SimulatedMedia implements MediaPort {
  private entries: Entry[] | undefined;
  /** Lists nothing, as the X-E5 does in USB RAW CONV mode or with an empty card. */
  empty = false;

  constructor(
    private readonly samples: readonly string[],
    private readonly attached: () => boolean,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async card(): Promise<Entry[]> {
    if (this.entries) return this.entries;
    const jpegs = await Promise.all(this.samples.map(async (file) => new Uint8Array(await readFile(file))));
    const start = this.now().getTime();
    const entries: Entry[] = [];
    let handle = 0x100;
    for (let index = 0; index < SHOTS; index++) {
      const jpeg = jpegs[index % jpegs.length];
      if (!jpeg) continue;
      // Six shots a day, newest today, a few minutes apart.
      const created = new Date(
        start - Math.floor(index / 6) * DAY_MS - (index % 6) * 7 * 60_000,
      ).toISOString();
      const base = `DSCF${String(4120 - index).padStart(4, '0')}`;
      if (index % 2 === 0) {
        const raf = fakeRaf(jpeg);
        entries.push({
          file: { handle: handle++, name: `${base}.RAF`, size: raf.length, created, raw: true },
          bytes: () => Promise.resolve(raf),
        });
      }
      entries.push({
        file: { handle: handle++, name: `${base}.JPG`, size: jpeg.length, created, raw: false },
        bytes: () => Promise.resolve(jpeg),
      });
    }
    this.entries = entries;
    return entries;
  }

  private async entry(handle: number): Promise<Result<Entry, CameraError>> {
    if (!this.attached()) return err(cameraError('NO_CAMERA', 'Keine Kamera angeschlossen (Simulator).'));
    const found = (await this.card()).find((entry) => entry.file.handle === handle);
    return found
      ? ok(found)
      : err(cameraError('MEDIA_NOT_FOUND', 'Die Aufnahme ist nicht mehr auf der Karte.'));
  }

  async list(): Promise<Result<CameraFile[], CameraError>> {
    if (!this.attached()) return err(cameraError('NO_CAMERA', 'Keine Kamera angeschlossen (Simulator).'));
    if (this.empty) return ok([]);
    return ok((await this.card()).map((entry) => entry.file));
  }

  async thumbnail(handle: number, maxPixels = 160): Promise<Result<Uint8Array, CameraError>> {
    const found = await this.entry(handle);
    if (!found.ok) return found;
    const bytes = await found.value.bytes();
    const jpeg = found.value.file.raw ? bytes.subarray(RAF_HEADER) : bytes;
    const image = nativeImage.createFromBuffer(Buffer.from(jpeg));
    const { width, height } = image.getSize();
    const scaled = width >= height ? image.resize({ width: maxPixels }) : image.resize({ height: maxPixels });
    return ok(new Uint8Array(scaled.toJPEG(85)));
  }

  async read(handle: number, offset: number, length: number): Promise<Result<Uint8Array, CameraError>> {
    const found = await this.entry(handle);
    if (!found.ok) return found;
    const bytes = await found.value.bytes();
    return ok(bytes.slice(offset, offset + length));
  }

  async download(handle: number, folder: string, name: string): Promise<Result<string, CameraError>> {
    const found = await this.entry(handle);
    if (!found.ok) return found;
    await writeFile(path.join(folder, name), await found.value.bytes(), { flag: 'wx' });
    return ok(name);
  }
}
