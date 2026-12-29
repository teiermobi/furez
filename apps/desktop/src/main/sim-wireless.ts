import { err, ok, type Result } from '@frs/domain';
import {
  cameraError,
  type CameraError,
  type CameraFile,
  type WirelessPort,
  type WirelessStage,
} from '@frs/application';
import { messages } from '../shared/i18n';
import type { SimulatedMedia } from './sim-media';

/** The simulated card over the camera's Wi-Fi: the same photos, only while the cable is out, and at a Wi-Fi's pace. */
export class SimulatedWireless implements WirelessPort {
  /** macOS asks for permission, and the camera for OK before it hands anything out. */
  asks = false;
  /** Called with every step on the way, as the camera helper does. */
  onStage: (stage: WirelessStage) => void = () => undefined;
  onProgress: (handle: number, received: number, size: number) => void = () => undefined;
  isOpen = false;
  /** The connection is gone, until the next question; for good when the camera is switched off. */
  private broken: 'off' | 'gone' | undefined;

  constructor(
    private readonly media: SimulatedMedia,
    private readonly cabled: () => boolean,
    private readonly paired: () => Promise<boolean>,
    private readonly latency: number,
  ) {}

  async open(): Promise<Result<number, CameraError>> {
    if (!(await this.paired())) return err(cameraError('NOT_PAIRED', messages.helper.notPaired));
    await this.wait(8);
    if (this.cabled()) return err(cameraError('CAMERA_BUSY', messages.helper.networkBusy));
    this.onStage('network');
    await this.wait(14);
    if (this.asks) {
      this.onStage('permit');
      await this.wait(14);
    }
    this.onStage('camera');
    await this.wait(5);
    if (this.asks) {
      this.onStage('confirm');
      await this.wait(20);
    }
    this.isOpen = true;
    this.broken = undefined;
    const files = await this.media.list();
    return files.ok ? ok(files.value.length) : files;
  }

  close(): Promise<void> {
    this.isOpen = false;
    return Promise.resolve();
  }

  /** The connection breaks off, or the camera is switched off. */
  lose(how: 'off' | 'gone'): void {
    if (!this.isOpen) return;
    this.broken = how;
    this.onStage('resting');
  }

  page(start: number, count: number): Promise<Result<CameraFile[], CameraError>> {
    return this.ask(2, async () => {
      const files = await this.media.list();
      return files.ok ? ok(files.value.slice(start, start + count)) : files;
    });
  }

  thumbnail(handle: number): Promise<Result<Uint8Array, CameraError>> {
    return this.ask(0.3, () => this.media.thumbnail(handle, 160));
  }

  preview(handle: number): Promise<Result<Uint8Array, CameraError>> {
    return this.ask(1, () => this.media.thumbnail(handle, 2048));
  }

  read(handle: number, offset: number, length: number): Promise<Result<Uint8Array, CameraError>> {
    return this.ask(0.2, () => this.media.read(handle, offset, length));
  }

  async download(handle: number, folder: string, name: string): Promise<Result<string, CameraError>> {
    for (let part = 1; part <= 8; part++) {
      if (this.broken) {
        const back = await this.comeBack();
        if (!back.ok) return back;
        part = 1;
      }
      await this.wait(1);
      this.onProgress(handle, part, 8);
    }
    return this.media.download(handle, folder, name);
  }

  private async ask<T>(
    steps: number,
    answer: () => Promise<Result<T, CameraError>>,
  ): Promise<Result<T, CameraError>> {
    if (this.broken) {
      const back = await this.comeBack();
      if (!back.ok) return back;
    }
    await this.wait(steps);
    return answer();
  }

  private async comeBack(): Promise<Result<true, CameraError>> {
    this.onStage('again');
    await this.wait(30);
    if (this.asks) {
      this.onStage('confirm');
      await this.wait(20);
    }
    if (this.broken === 'gone') {
      this.onStage('resting');
      return err(cameraError('DISCONNECTED', messages.helper.photosLost));
    }
    this.broken = undefined;
    this.onStage('open');
    return ok(true);
  }

  private wait(steps: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, steps * this.latency));
  }
}
