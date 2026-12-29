import { err, ok, type Result } from '@frs/domain';
import {
  cameraError,
  type CameraError,
  type CameraFile,
  type MediaPort,
  type WirelessPort,
  type WirelessStage,
} from '@frs/application';
import type { WirelessView } from '../shared/api';
import { messages } from '../shared/i18n';

/*
 * The camera's photos without a cable, as one more source for the photo view. Each file costs the camera a moment, so
 * the list comes in portions, the newest first, and grows while someone scrolls. While the way is open the Mac is on
 * the camera's network and not on the internet: when nobody has asked for anything for a while, it is closed.
 */

export const WIRELESS_SOURCE = 'wireless';
/** Files listed at once: about three rows of the contact sheet and as many RAWs. */
const PORTION = 40;
/** Files asked for in one call, so a wait can end in between. */
const STEP = 10;
const REST_MS = 5 * 60_000;

export interface WirelessMediaDeps {
  port: WirelessPort;
  /** The Bluetooth connection only served to wake the camera. */
  letGo: () => Promise<void>;
  changed: (view: WirelessView) => void;
  log: (message: string) => void;
  restAfter?: number;
}

export class WirelessMedia implements MediaPort {
  private stage: WirelessView['stage'] = 'closed';
  private back: WirelessView['back'];
  private ended: WirelessView['ended'];
  private files: CameraFile[] = [];
  /** How far the camera's list has been read; files that are gone meanwhile count as well. */
  private position = 0;
  private wanted = 0;
  private total = 0;
  private loading: Promise<Result<CameraFile[], CameraError>> | undefined;
  private rest: ReturnType<typeof setTimeout> | undefined;
  /** Counts openings and closings: what belongs to an earlier one no longer counts. */
  private round = 0;
  /**
   * The camera answers one question after the other, and nothing else while it hands out a file. Each call waits here
   * for its turn: its time limit starts only then.
   */
  private turn: Promise<unknown> = Promise.resolve();
  /** Until the Mac is back on its own network, there is no way to the camera again. */
  private closing: Promise<void> | undefined;

  constructor(private readonly deps: WirelessMediaDeps) {}

  view(): WirelessView {
    return {
      stage: this.stage,
      ...(this.back ? { back: this.back } : {}),
      ...(this.ended ? { ended: this.ended } : {}),
    };
  }

  /** False when it was given up on the way there. */
  async open(): Promise<Result<boolean, CameraError>> {
    if (this.stage === 'open') return ok(true);
    if (this.stage !== 'closed') return err(cameraError('CAMERA_BUSY', messages.shots.connecting));
    const own = ++this.round;
    this.ended = undefined;
    this.enter('bluetooth');
    await this.closing;
    const opened = await this.deps.port.open();
    if (own !== this.round) return ok(false);
    if (!opened.ok) {
      this.deps.log(`Photos without a cable: ${opened.error.kind}`);
      await this.finish();
      return opened;
    }
    this.files = [];
    this.position = 0;
    this.wanted = PORTION;
    this.total = opened.value;
    this.turn = Promise.resolve();
    this.enter('open');
    this.touch();
    return ok(true);
  }

  async close(ended?: WirelessView['ended']): Promise<void> {
    if (this.stage === 'closed') return;
    this.round++;
    this.ended = ended;
    clearTimeout(this.rest);
    this.enter('closed');
    this.closing = (async () => {
      await this.deps.port.close();
      await this.deps.letGo();
    })().finally(() => {
      this.closing = undefined;
    });
    await this.closing;
  }

  /** What the camera helper reports. */
  reached(stage: WirelessStage): void {
    if (this.stage === 'open') this.whileOpen(stage);
    else if (this.stage !== 'closed') this.onTheWay(stage);
  }

  /** That it is open counts only once its list is there, and why it did not open is what open() says. */
  private onTheWay(stage: WirelessStage): void {
    if (stage === 'open' || stage === 'closed' || stage === 'resting' || stage === 'again') return;
    if (stage !== this.stage) this.enter(stage);
  }

  /** The photos stay on the screen while the connection comes back. Only when that fails is the camera gone. */
  private whileOpen(stage: WirelessStage): void {
    switch (stage) {
      case 'again':
      case 'permit':
      case 'confirm':
        this.back = stage;
        this.enter('open');
        return;
      case 'open':
        if (!this.back) return;
        this.back = undefined;
        this.enter('open');
        return;
      case 'resting':
        // It broke off while nobody asked for anything: the next question brings it back.
        if (this.back) void this.close('lost');
        return;
      case 'closed':
        this.round++;
        this.ended = 'lost';
        void this.finish();
    }
  }

  /** There are more files on the card than listed so far. */
  get hasOlder(): boolean {
    return this.stage === 'open' && this.position < this.total;
  }

  /** The next listing holds one portion more. */
  more(): void {
    this.wanted = Math.min(this.position + PORTION, this.total);
  }

  /** Something is going on: the way stays open. */
  touch(): void {
    clearTimeout(this.rest);
    if (this.stage !== 'open') return;
    this.rest = setTimeout(() => {
      this.deps.log('Photos without a cable: closed after a rest');
      void this.close('rest');
    }, this.deps.restAfter ?? REST_MS);
  }

  list(): Promise<Result<CameraFile[], CameraError>> {
    this.loading ??= this.load().finally(() => {
      this.loading = undefined;
    });
    return this.loading;
  }

  thumbnail(handle: number): Promise<Result<Uint8Array, CameraError>> {
    return this.ask(() => this.deps.port.thumbnail(handle));
  }

  preview(handle: number): Promise<Result<Uint8Array, CameraError>> {
    return this.ask(() => this.deps.port.preview(handle));
  }

  read(handle: number, offset: number, length: number): Promise<Result<Uint8Array, CameraError>> {
    return this.ask(() => this.deps.port.read(handle, offset, length));
  }

  download(handle: number, folder: string, name: string): Promise<Result<string, CameraError>> {
    return this.ask(() => this.deps.port.download(handle, folder, name));
  }

  private async load(): Promise<Result<CameraFile[], CameraError>> {
    while (this.position < Math.min(this.wanted, this.total)) {
      const count = Math.min(STEP, this.wanted - this.position);
      const page = await this.ask(() => this.deps.port.page(this.position, count));
      if (!page.ok) return page;
      this.position += count;
      this.files.push(...page.value);
    }
    return this.stage === 'open' ? ok([...this.files]) : this.none();
  }

  private ask<T>(question: () => Promise<Result<T, CameraError>>): Promise<Result<T, CameraError>> {
    const own = this.round;
    const answer = this.turn.then(async () => {
      if (this.stage !== 'open' || own !== this.round) return this.none();
      // A film may take longer than the rest after which the way is closed.
      clearTimeout(this.rest);
      const reply = await question();
      if (own === this.round) this.touch();
      return reply;
    });
    this.turn = answer.catch(() => undefined);
    return answer;
  }

  private none(): Result<never, CameraError> {
    return err(cameraError('NO_CAMERA', messages.camera.none));
  }

  private async finish(): Promise<void> {
    clearTimeout(this.rest);
    this.enter('closed');
    await this.deps.letGo();
  }

  private enter(stage: WirelessView['stage']): void {
    this.stage = stage;
    if (stage !== 'open') this.back = undefined;
    this.deps.changed(this.view());
  }
}
