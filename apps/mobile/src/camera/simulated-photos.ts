import type { CameraFile, ShotFile } from '@frs/application';
import { err, ok } from '@frs/domain';
import { Directory, File, Paths } from 'expo-file-system';
import { AppState, Image, Settings } from 'react-native';
import type { PhotoNews, PhotoResult, PhotoSource, PhotoStage } from './photo-source';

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
/** Pauses of the camera, in milliseconds. An X-E5 needs 300 to 500 for the description of one file. */
const PACE = { stage: 900, confirm: 3000, again: 4000, describe: 300, preview: 360, piece: 60 };
const PIECES = 12;
/** So much later than answers do news arrive, as on the phone. */
const LATE = 60;
/** So long the real one waits for somebody who has left the app. */
const PATIENCE = 20_000;
/** The first connection of an iPhone ended after 14 seconds: iOS had left the Wi-Fi. */
const BREAK = 14_000;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A card with pictures of the last weeks: the app's own samples, over and over. For test builds only. */
export class SimulatedPhotos implements PhotoSource {
  private news: PhotoNews | undefined;
  private stage: PhotoStage = 'closed';
  private readonly card: CameraFile[];
  private readonly folder = new Directory(Paths.cache, 'camera-photos');
  /** One question at a time. */
  private turn: Promise<unknown> = Promise.resolve();
  private left = 0;
  /**
   * `-photosBreak back` as a launch argument: the network goes away after a while and comes back. `gone`: it does not
   * come back by itself, only when somebody asks for it.
   */
  private toBreak = String(Settings.get('photosBreak') ?? '');
  private wayBack = true;

  /** `paired` says whether the simulated camera knows this phone. */
  constructor(private readonly paired: () => Promise<boolean>) {
    AppState.addEventListener('change', (state) => {
      if (state === 'background') this.left = Date.now();
      else if (state === 'active' && this.left > 0) {
        if (Date.now() - this.left > PATIENCE) this.rest();
        this.left = 0;
      }
    });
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
    // Somebody asks for it by hand: the camera is there again.
    this.wayBack = true;
    if (this.now() !== 'closed') return this.answer(0, () => this.card.length);
    if (!(await this.paired())) return err({ kind: 'NOT_PAIRED' });
    for (const stage of ['bluetooth', 'network', 'permit', 'camera', 'confirm'] as const) {
      this.enter(stage);
      await pause(stage === 'confirm' ? PACE.confirm : PACE.stage);
      // Somebody has closed it in the meantime.
      if (this.stage !== stage) return err({ kind: 'DISCONNECTED' });
    }
    this.enter('open');
    if (this.toBreak) {
      this.wayBack = this.toBreak === 'back';
      this.toBreak = '';
      setTimeout(() => {
        this.rest();
      }, BREAK);
    }
    return ok(this.card.length);
  }

  close(): Promise<void> {
    this.enter('closed');
    return Promise.resolve();
  }

  async files(from: number, count: number): PhotoResult<{ files: CameraFile[]; total: number }> {
    const files = this.card.slice(from, from + count);
    for (const file of files) {
      const described = await this.answer(PACE.describe, () => file);
      if (!described.ok) return described;
    }
    return ok({ files, total: this.card.length });
  }

  /** It came with the description of its file. */
  thumbnail(handle: number): PhotoResult<string> {
    return Promise.resolve(ok(this.sample(handle)));
  }

  preview({ handle }: ShotFile): PhotoResult<string> {
    return this.answer(PACE.preview, () => this.sample(handle));
  }

  async original({ handle, name, size }: ShotFile): PhotoResult<string> {
    for (let piece = 1; piece <= PIECES; piece += 1) {
      const handed = await this.answer(PACE.piece, () => true);
      if (!handed.ok) return handed;
      const received = (size * piece) / PIECES;
      this.tell((news) => {
        news.progress(handle, received, size);
      });
    }
    const place = new Directory(this.folder, String(handle));
    place.create({ intermediates: true, idempotent: true });
    const copy = new File(place, name);
    if (!copy.exists) await new File(this.sample(handle)).copy(copy);
    return ok(copy.uri);
  }

  listen(news: PhotoNews): () => void {
    this.news = news;
    return () => {
      this.news = undefined;
    };
  }

  private enter(stage: PhotoStage): void {
    if (stage === this.stage) return;
    this.stage = stage;
    this.tell((news) => {
      news.stage(stage);
    });
  }

  private rest(): void {
    if (this.stage === 'open') this.enter('resting');
  }

  /** The camera answers one question after the other. After a break the question is asked again on the new connection. */
  private answer<T>(ms: number, value: () => T): PhotoResult<T> {
    const answer = this.turn.then(async () => {
      do {
        if (this.now() === 'resting') {
          this.enter('again');
          await pause(PACE.again);
          if (this.now() === 'again') this.enter(this.wayBack ? 'open' : 'resting');
          if (this.now() !== 'open') break;
        }
        await pause(ms);
        if (this.now() === 'open') return ok(value());
      } while (this.now() === 'resting');
      return err({ kind: 'DISCONNECTED' });
    });
    this.turn = answer;
    return answer;
  }

  /** It may have changed during a pause. */
  private now(): PhotoStage {
    return this.stage;
  }

  private tell(say: (news: PhotoNews) => void): void {
    setTimeout(() => {
      if (this.news) say(this.news);
    }, LATE);
  }

  private sample(handle: number): string {
    const asset = SAMPLES[Math.floor(handle / 2) % SAMPLES.length] ?? 0;
    return Image.resolveAssetSource(asset)?.uri ?? '';
  }
}
