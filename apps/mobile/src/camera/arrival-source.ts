import { err, ok, type Result } from '@frs/domain';
import { cameraArrivals, type CameraArrivals, type LinkAnswer } from '../../modules/camera-link';
import type { ArrivalStage } from '../core/arrival';

export interface ArrivalProblem {
  kind: string;
  /** Only to tell apart what has the same kind. Nobody reads it. */
  message: string;
}

/** News can come after an answer that was given later: iOS hands answers over first. */
export interface ArrivalNews {
  /** The camera has said whether pictures wait. */
  report: (waiting: boolean) => void;
  stage: (stage: ArrivalStage) => void;
  progress: (at: number, count: number, part: number) => void;
  /** One has come. Its copy for the screen, when there is one, and whether the Photos app has taken it. */
  arrived: (picture: string | undefined, kept: boolean) => void;
}

/** New pictures that the camera hands out by itself. It knows itself what it was told last: that outlives the app. */
export interface ArrivalSource {
  /** `messages`: iOS shows them when the app is not in front. */
  state(): Promise<{ wanted: boolean; waiting: boolean; messages: boolean }>;
  /** Asks for what iOS wants to be asked for. */
  allow(): Promise<Result<true, ArrivalProblem>>;
  want(on: boolean): Promise<void>;
  /** What stands in the message when a picture waits and nobody looks at the app. */
  say(title: string, text: string): void;
  /** Brings all that wait, and puts them into the Photos app. Answers how many came. */
  fetch(): Promise<Result<number, ArrivalProblem>>;
  /** The picture on its way still comes, the others wait. */
  enough(): Promise<void>;
  /** Returns the way to stop listening. */
  listen(news: ArrivalNews): () => void;
  /** Presses the shutter of the simulated camera. */
  shoot?: () => void;
}

class NativeArrivals implements ArrivalSource {
  constructor(private readonly native: CameraArrivals) {}

  state(): ReturnType<ArrivalSource['state']> {
    return this.native.state();
  }

  async allow(): Promise<Result<true, ArrivalProblem>> {
    const answer = result(await this.native.allow());
    return answer.ok ? ok(true) : answer;
  }

  want(on: boolean): Promise<void> {
    return on ? this.native.want() : this.native.unwant();
  }

  say(title: string, text: string): void {
    this.native.say(title, text);
  }

  async fetch(): Promise<Result<number, ArrivalProblem>> {
    return result(await this.native.fetch());
  }

  enough(): Promise<void> {
    return this.native.enough();
  }

  listen({ report, stage, progress, arrived }: ArrivalNews): () => void {
    const all = [
      this.native.addListener('report', ({ waiting }) => {
        report(waiting);
      }),
      this.native.addListener('stage', (event) => {
        stage(event.stage as ArrivalStage);
      }),
      this.native.addListener('progress', ({ at, count, received, size }) => {
        progress(at, count, size > 0 ? Math.min(1, received / size) : 0);
      }),
      this.native.addListener('arrived', ({ picture, kept }) => {
        arrived(picture ?? undefined, kept);
      }),
    ];
    return () => {
      for (const one of all) one.remove();
    };
  }
}

function result<T>(answer: LinkAnswer<T>): Result<T, ArrivalProblem> {
  return answer.ok ? ok(answer.value) : err({ kind: answer.kind, message: answer.message });
}

/** Nothing where there is no way to the camera yet: on Android. */
export const realArrivals = (): ArrivalSource | undefined =>
  cameraArrivals ? new NativeArrivals(cameraArrivals) : undefined;
