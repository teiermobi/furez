import type { CameraFile, ShotFile, WirelessStage } from '@frs/application';
import { err, ok, type Result } from '@frs/domain';
import { cameraPhotos, type CameraPhotos, type LinkAnswer } from '../../modules/camera-link';

/** Why something did not work, by the words of the bridge. The sentence for it is in the texts of the app. */
export interface PhotoProblem {
  kind: string;
}

export type PhotoResult<T> = Promise<Result<T, PhotoProblem>>;

/**
 * The steps of the way there, and on the phone three more: the camera does not answer and is waited for, the connection
 * has ended but the list is still there, and it is being opened anew.
 */
export type PhotoStage = WirelessStage | 'away' | 'resting' | 'again';

/** News can come after an answer that was given later: iOS hands answers over first. */
export interface PhotoNews {
  stage: (stage: PhotoStage) => void;
  progress: (handle: number, received: number, size: number) => void;
}

/** The pictures on the camera, read-only. Files are named by where they lie on the phone. */
export interface PhotoSource {
  /** The number of files on the card. After a rest the session goes on: files keep their numbers. */
  open(): PhotoResult<number>;
  close(): Promise<void>;
  /** Hangs up, and keeps the list: the next question, or `open`, goes on with it. */
  rest(): Promise<void>;
  /** `from` counts from the newest one. Pictures taken during a rest come in front, and count into `total`. */
  files(from: number, count: number): PhotoResult<{ files: CameraFile[]; total: number }>;
  thumbnail(handle: number): PhotoResult<string>;
  /** Large enough for the screen. */
  preview(file: ShotFile): PhotoResult<string>;
  original(file: ShotFile): PhotoResult<string>;
  /** Returns the way to stop listening. */
  listen(news: PhotoNews): () => void;
}

class NativePhotos implements PhotoSource {
  constructor(private readonly native: CameraPhotos) {}

  async open(): PhotoResult<number> {
    return result(await this.native.open());
  }

  close(): Promise<void> {
    return this.native.close();
  }

  rest(): Promise<void> {
    return this.native.rest();
  }

  async files(from: number, count: number): PhotoResult<{ files: CameraFile[]; total: number }> {
    return result(await this.native.files(from, count));
  }

  async thumbnail(handle: number): PhotoResult<string> {
    return result(await this.native.thumbnail(handle));
  }

  async preview(file: ShotFile): PhotoResult<string> {
    const copy = await this.native.preview(file.handle);
    // Not every picture has a copy for the screen. A JPEG or HEIF can be shown as it is, a RAW file cannot.
    const shows = file.format === 'jpeg' || file.format === 'heif';
    return !copy.ok && copy.kind === 'PTP_ERROR' && shows ? this.original(file) : result(copy);
  }

  async original({ handle, name }: ShotFile): PhotoResult<string> {
    return result(await this.native.original(handle, name));
  }

  listen({ stage, progress }: PhotoNews): () => void {
    const both = [
      this.native.addListener('stage', (event) => {
        stage(event.stage as PhotoStage);
      }),
      this.native.addListener('progress', ({ handle, received, size }) => {
        progress(handle, received, size);
      }),
    ];
    return () => {
      for (const one of both) one.remove();
    };
  }
}

function result<T>(answer: LinkAnswer<T>): Result<T, PhotoProblem> {
  return answer.ok ? ok(answer.value) : err({ kind: answer.kind });
}

/** Nothing where there is no way to the camera yet: on Android. */
export const realPhotos = (): PhotoSource | undefined =>
  cameraPhotos ? new NativePhotos(cameraPhotos) : undefined;
