import type { CameraFile, ShotFile, WirelessStage } from '@frs/application';
import { err, ok, type Result } from '@frs/domain';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'react-native';
import type { PhotoNews, PhotoProblem, PhotoResult, PhotoSource } from './photo-source';

/* eslint-disable @typescript-eslint/no-require-imports -- pictures come into the bundle this way */
const SAMPLES = [
  require('../../assets/samples/landscape.jpg') as number,
  require('../../assets/samples/street.jpg') as number,
  require('../../assets/samples/portrait.jpg') as number,
];
/* eslint-enable @typescript-eslint/no-require-imports */

const SHOTS = 130;
const NEWEST = 1074;
const HOUR_MS = 3_600_000;
/** Pauses of the camera, in milliseconds. */
const PACE = { stage: 900, confirm: 3000, ask: 25, piece: 60 };
const PIECES = 12;
/** So much later than answers do news arrive, as on the phone. */
const LATE = 60;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A card with pictures of the last weeks: the app's own samples, over and over. For test builds only. */
export class SimulatedPhotos implements PhotoSource {
  private news: PhotoNews | undefined;
  private stage: WirelessStage = 'closed';
  private readonly card: CameraFile[];
  private readonly folder = new Directory(Paths.cache, 'camera-photos');

  /** `paired` says whether the simulated camera knows this phone. */
  constructor(private readonly paired: () => Promise<boolean>) {
    const now = Date.now();
    this.card = Array.from({ length: SHOTS }, (_, index): CameraFile[] => {
      const base = `DSCF${String(NEWEST - index).padStart(4, '0')}`;
      const created = new Date(now - (1 + index * 3.4) * HOUR_MS).toISOString();
      const file = (kind: string, size: number, raw: boolean): CameraFile => ({
        handle: (NEWEST - index) * 2 + Number(raw),
        name: `${base}.${kind}`,
        size,
        created,
        raw,
      });
      return index % 3 === 1
        ? [file('JPG', 11_400_000, false)]
        : [file('RAF', 41_700_000, true), file('JPG', 12_800_000, false)];
    }).flat();
  }

  async open(): PhotoResult<number> {
    if (!(await this.paired())) return err({ kind: 'NOT_PAIRED' });
    for (const stage of ['bluetooth', 'network', 'permit', 'camera', 'confirm'] as const) {
      this.enter(stage);
      await pause(stage === 'confirm' ? PACE.confirm : PACE.stage);
      // Somebody has closed it in the meantime.
      if (this.stage !== stage) return err({ kind: 'DISCONNECTED' });
    }
    this.enter('open');
    return ok(this.card.length);
  }

  close(): Promise<void> {
    this.enter('closed');
    return Promise.resolve();
  }

  async files(from: number, count: number): PhotoResult<{ files: CameraFile[]; total: number }> {
    await pause(PACE.ask * count);
    return this.whileOpen({ files: this.card.slice(from, from + count), total: this.card.length });
  }

  async thumbnail(handle: number): PhotoResult<string> {
    await pause(PACE.ask);
    return this.whileOpen(this.sample(handle));
  }

  async preview({ handle }: ShotFile): PhotoResult<string> {
    await pause(PACE.piece * 6);
    return this.whileOpen(this.sample(handle));
  }

  async original({ handle, name, size }: ShotFile): PhotoResult<string> {
    for (let piece = 1; piece <= PIECES; piece += 1) {
      await pause(PACE.piece);
      const received = (size * piece) / PIECES;
      this.tell((news) => {
        news.progress(handle, received, size);
      });
    }
    const place = new Directory(this.folder, String(handle));
    place.create({ intermediates: true, idempotent: true });
    const copy = new File(place, name);
    if (!copy.exists) await new File(this.sample(handle)).copy(copy);
    return this.whileOpen(copy.uri);
  }

  listen(news: PhotoNews): () => void {
    this.news = news;
    return () => {
      this.news = undefined;
    };
  }

  private enter(stage: WirelessStage): void {
    if (stage === this.stage) return;
    this.stage = stage;
    this.tell((news) => {
      news.stage(stage);
    });
  }

  private tell(say: (news: PhotoNews) => void): void {
    setTimeout(() => {
      if (this.news) say(this.news);
    }, LATE);
  }

  private whileOpen<T>(value: T): Result<T, PhotoProblem> {
    return this.stage === 'open' ? ok(value) : err({ kind: 'DISCONNECTED' });
  }

  private sample(handle: number): string {
    const asset = SAMPLES[Math.floor(handle / 2) % SAMPLES.length] ?? 0;
    return Image.resolveAssetSource(asset)?.uri ?? '';
  }
}
