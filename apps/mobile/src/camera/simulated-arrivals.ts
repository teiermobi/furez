import type { SimulatedBluetooth } from '@frs/application';
import { err, ok, type Result } from '@frs/domain';
import { Directory, File, Paths } from 'expo-file-system';
import { AppState, Image } from 'react-native';
import { cameraArrivals, cameraLink, cameraPhotos } from '../../modules/camera-link';
import type { ArrivalStage } from '../core/arrival';
import type { ArrivalNews, ArrivalProblem, ArrivalSource } from './arrival-source';
import { arrivalRefusal, isArriving, shootsAlone } from './rehearsal';

/* eslint-disable @typescript-eslint/no-require-imports -- pictures come into the bundle this way */
const SAMPLES = [
  require('../../assets/samples/landscape.jpg') as number,
  require('../../assets/samples/street.jpg') as number,
  require('../../assets/samples/portrait.jpg') as number,
];
/* eslint-enable @typescript-eslint/no-require-imports */

const NEWEST = 1074;
/** Pauses, in milliseconds. A phone takes a few seconds into a network that has only just opened. */
const PACE = { report: 400, network: 4000, camera: 1200, piece: 200, goodbye: 400 };
const SLOW = { ...PACE, network: 15_000, piece: 400 };
const PIECES = 14;
/** So long after somebody has left the app the shutter is pressed, when that is to be seen. */
const AWAY_S = 1.5;
const REFUSALS: Readonly<Partial<Record<string, string>>> = {
  noJoin: 'NETWORK_FAILED',
  noLocal: 'NETWORK_DENIED',
  busy: 'CAMERA_BUSY',
};

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The simulated camera hands out a picture whenever somebody presses its shutter. What comes is the app's own samples. */
export class SimulatedArrivals implements ArrivalSource {
  private news: ArrivalNews | undefined;
  private wanted = isArriving();
  /** How many wait, and how many were taken. */
  private waiting = 0;
  private taken = 0;
  private isEnough = false;
  private readonly folder = new Directory(Paths.cache, 'simulated-arrivals');
  /** Once. */
  private toRefuse = REFUSALS[arrivalRefusal()];
  private readonly pace = arrivalRefusal() === 'slow' ? SLOW : PACE;

  constructor(private readonly bluetooth: SimulatedBluetooth) {
    if (!shootsAlone()) return;
    AppState.addEventListener('change', (state) => {
      if (state === 'background') void this.shootAway();
    });
  }

  /** A real camera wakes the app over Bluetooth. This one asks iOS for the time, and does without timers: they may sleep. */
  private async shootAway(): Promise<void> {
    if (!(await cameraLink?.away(AWAY_S))) return;
    this.taken += 1;
    if (!this.wanted) return;
    this.waiting += 1;
    await this.report();
  }

  readonly shoot = (): void => {
    this.taken += 1;
    if (!this.wanted) return;
    this.waiting += 1;
    setTimeout(() => void this.report(), this.pace.report);
  };

  private async report(): Promise<void> {
    if (!(await this.isLinked()) || !this.wanted) return;
    this.news?.report(this.waiting > 0);
    if (AppState.currentState === 'background') await cameraArrivals?.announce();
  }

  private async isLinked(): Promise<boolean> {
    const state = await this.bluetooth.state();
    return state.ok && state.value.camera !== null;
  }

  async state(): ReturnType<ArrivalSource['state']> {
    const messages = (await cameraArrivals?.state())?.messages ?? true;
    return { wanted: this.wanted, waiting: this.waiting > 0, messages };
  }

  async allow(): Promise<Result<true, ArrivalProblem>> {
    const answer = await cameraArrivals?.allow();
    return answer && !answer.ok ? err({ kind: answer.kind, message: '' }) : ok(true);
  }

  want(on: boolean): Promise<void> {
    this.wanted = on;
    if (!on) this.waiting = 0;
    return Promise.resolve();
  }

  say(title: string, text: string): void {
    cameraArrivals?.say(title, text);
  }

  async fetch(): Promise<Result<number, ArrivalProblem>> {
    this.isEnough = false;
    this.enter('network');
    await pause(this.pace.network);
    const kind = this.toRefuse;
    this.toRefuse = undefined;
    if (kind !== undefined) return err({ kind, message: '' });
    this.enter('pictures');
    await pause(this.pace.camera);
    let came = 0;
    while (this.waiting > 0 && !this.hasEnough()) {
      for (let piece = 1; piece <= PIECES; piece += 1) {
        await pause(this.pace.piece);
        this.news?.progress(came + 1, came + this.waiting, piece / PIECES);
      }
      this.waiting -= 1;
      came += 1;
      await this.handOver(this.taken - this.waiting);
    }
    if (came === 0) return err({ kind: 'DISCONNECTED', message: '' });
    await pause(this.pace.goodbye);
    return ok(came);
  }

  /** Puts it where the real ones go. */
  private async handOver(number: number): Promise<void> {
    const asset = SAMPLES[number % SAMPLES.length] ?? 0;
    const picture = Image.resolveAssetSource(asset)?.uri ?? '';
    this.folder.create({ intermediates: true, idempotent: true });
    const copy = new File(this.folder, `DSCF${NEWEST + number}.JPG`);
    if (!copy.exists) await new File(picture).copy(copy);
    const answer = await cameraPhotos?.keep([[copy.uri]]);
    this.news?.arrived(picture, answer?.ok === true && answer.value > 0);
  }

  /** It may have changed during a pause. */
  private hasEnough(): boolean {
    return this.isEnough;
  }

  enough(): Promise<void> {
    this.isEnough = true;
    return Promise.resolve();
  }

  listen(news: ArrivalNews): () => void {
    this.news = news;
    return () => {
      this.news = undefined;
    };
  }

  private enter(stage: ArrivalStage): void {
    this.news?.stage(stage);
  }
}
