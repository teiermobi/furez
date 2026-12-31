import {
  arrivedBytes,
  compareVersions,
  err,
  FIRST_WITH_LARGE_PIECES,
  hasArrived,
  missingParts,
  ok,
  readInterfaceFile,
  rotatingSum,
  updatePart,
  updateQuestion,
  type Result,
  type UpdateAnswer,
  type UpdateObstacle,
} from '@frs/domain';
import { cameraError, type CameraError } from './errors';

/** A settings file without the answer that lay in it. */
export interface UpdateReading {
  file: Uint8Array;
  answer: UpdateAnswer | undefined;
}

/** The way to the camera that is open now, over the cable or over Bluetooth. Its service stores a backup first. */
export interface UpdateLink {
  /** Bytes of a part: with these it starts, fast or not, and it never gets below those. */
  readonly largestFast: number;
  readonly largest: number;
  readonly least: number;
  read(): Promise<Result<UpdateReading, CameraError>>;
  /** `fast`: in larger pieces than settings, for a camera whose FUREZ takes them. */
  offer(
    file: Uint8Array,
    progress: (share: number) => void,
    fast: boolean,
  ): Promise<Result<true, CameraError>>;
}

export type UpdateWay = <T>(
  work: (link: UpdateLink) => Promise<Result<T, CameraError>>,
) => Promise<Result<T, CameraError>>;

export interface UpdateProgress {
  /** Bytes on the camera, those on their way among them. */
  sent: number;
  total: number;
}

export interface UpdateServiceDeps {
  through: UpdateWay;
  progress: (progress: UpdateProgress) => void;
}

/** So often in a row nothing may arrive, each time in parts half the size of those before, once fast is off. */
const LOSSES = 4;
/** The camera found every part right and the whole wrong: that can happen once. */
const DAMAGES = 1;
/** A question that broke off is asked again. */
const QUESTIONS = 3;

/**
 * Brings a new FUREZ to a camera whose FUREZ can take one (camera/x-e5/receive.c). Nothing here writes into the
 * camera's memory: the camera collects the parts, and then a page on its screen asks the photographer. What the camera
 * says about a transfer counts for nothing, since it refuses every part as settings; only its next settings file tells
 * what has arrived.
 */
export class UpdateService {
  private stopped = false;

  constructor(private readonly deps: UpdateServiceDeps) {}

  /** Which FUREZ runs on the camera, and how far an update is. A page that was put off there opens again. */
  ask(): Promise<Result<UpdateAnswer, CameraError>> {
    return this.deps.through(async (link) => {
      const asked = await question(link);
      return asked.ok ? ok(asked.value.answer) : asked;
    });
  }

  /** The same without a question: undefined when the camera was switched off since the last one. */
  look(): Promise<Result<UpdateAnswer | undefined, CameraError>> {
    return this.deps.through(async (link) => {
      const reading = await link.read();
      return reading.ok ? ok(reading.value.answer) : reading;
    });
  }

  /** Ends `send` after the part that is on its way. What has arrived stays on the camera until it is switched off. */
  stop(): void {
    this.stopped = true;
  }

  /**
   * Sends what the camera does not have yet. Done when its page is open, or was already answered. With `onlyNewer`
   * nothing is sent to a camera that already runs this version or a later one; its answer says which.
   */
  send(update: Uint8Array, { onlyNewer = false } = {}): Promise<Result<UpdateAnswer, CameraError>> {
    this.stopped = false;
    const file = readInterfaceFile(update);
    if (!file?.forFlash)
      return Promise.resolve(err(cameraError('UPDATE_FILE', 'Diese Datei ist kein FUREZ für die Kamera.')));
    return this.deps.through((link) => this.deliver(link, update, onlyNewer ? file.version : undefined));
  }

  private async deliver(
    link: UpdateLink,
    update: Uint8Array,
    /** Only a camera with an older version than this gets it. */
    newer: string | undefined,
  ): Promise<Result<UpdateAnswer, CameraError>> {
    const total = update.length;
    const asked = await question(link, update);
    if (!asked.ok) return asked;
    let { file, answer } = asked.value;
    if (newer !== undefined && compareVersions(newer, answer.version) <= 0) return ok(answer);
    let [losses, damages] = [0, 0];
    let fast = compareVersions(answer.version, FIRST_WITH_LARGE_PIECES) >= 0;
    let size = fast ? link.largestFast : link.largest;
    for (;;) {
      if (holds(answer, update)) {
        this.deps.progress({ sent: total, total });
        return ok(answer);
      }
      const before = arrivedBytes(answer, update);
      // All that is missing goes out in one go; what has arrived is asked only then, for that takes as long as a part.
      let sent: Result<true, CameraError> | undefined;
      let gone = before;
      for (const part of missingParts(answer, update, size)) {
        if (this.stopped)
          return err(cameraError('UPDATE_STOPPED', 'Angehalten. In der Kamera hat sich nichts geändert.'));
        if (sent && !sent.ok) break;
        const from = gone;
        const progress = (share: number): void => {
          this.deps.progress({ sent: from + Math.round(part.size * share), total });
        };
        progress(0);
        sent = await link.offer(updatePart(file, update, part), progress, fast);
        gone += part.size;
      }
      if (!sent) return err(incomplete(answer, update));
      const read = await link.read();
      if (!read.ok) return read;
      // Without an answer the camera was switched off in between: then all of it goes there once more.
      const after = read.value.answer
        ? ok({ file: read.value.file, answer: read.value.answer })
        : await question(link, update);
      if (!after.ok) return after;
      ({ file, answer } = after.value);
      const arrived = arrivedBytes(answer, update);
      const damaged = answer.obstacles.includes('damaged');
      const [obstacle] = answer.obstacles;
      if (obstacle && !(damaged && damages < DAMAGES)) return err(refusal(obstacle));
      if (damaged) damages += 1;
      else if (holds(answer, update) || arrived > before) losses = 0;
      else {
        losses += 1;
        // Less than before: the camera was switched off in between, and the part was not too large.
        if (arrived === before && !fast) size = Math.max(link.least, size / 2);
        if (losses > LOSSES) return err(sent.ok ? incomplete(answer, update) : sent.error);
      }
      // Whatever did not get through the first time goes the way that settings go.
      if (fast) [fast, size] = [false, link.largest];
    }
  }
}

/** Whether the camera has all of `update` and has opened its page for it, whatever became of it since. */
function holds(answer: UpdateAnswer, update: Uint8Array): boolean {
  return answer.state !== 'none' && answer.sum === rotatingSum(update) && hasArrived(answer, update);
}

/** `about`: the file it is about. Without it, a page for any file opens again. */
async function question(
  link: UpdateLink,
  about?: Uint8Array,
): Promise<Result<{ file: Uint8Array; answer: UpdateAnswer }, CameraError>> {
  for (let asked = 1; ; asked++) {
    const before = await link.read();
    if (!before.ok) return before;
    const known = before.value.answer;
    // Asked before, and nothing that a question would change: no page to open again, nothing in the way.
    if (known?.state === 'none' && known.obstacles.length === 0)
      return ok({ file: before.value.file, answer: known });
    const sent = await link.offer(updateQuestion(before.value.file, about), () => undefined, false);
    const after = await link.read();
    if (!after.ok) return after;
    const { file, answer } = after.value;
    if (answer) {
      const [obstacle] = answer.obstacles.filter((entry) => entry !== 'damaged');
      return obstacle ? err(refusal(obstacle)) : ok({ file, answer });
    }
    if (sent.ok)
      return err(
        cameraError(
          'NO_RECEIVER',
          'Diese Kamera nimmt FUREZ noch nicht ohne Karte an. Dafür braucht sie einmal Version 1.2 über die SD-Karte.',
        ),
      );
    if (asked >= QUESTIONS) return sent;
  }
}

function refusal(obstacle: UpdateObstacle): CameraError {
  switch (obstacle) {
    case 'notInMemory':
      return cameraError(
        'UPDATE_FROM_CARD',
        'FUREZ läuft auf dieser Kamera von der Karte. Erst wenn es fest eingebaut ist, geht ein Update ohne Karte.',
      );
    case 'noRoom':
      return cameraError(
        'UPDATE_NO_ROOM',
        'Bei der Sprache, die an der Kamera eingestellt ist, bleibt kein Platz für das Update. Stell für das Update eine andere ein und schalte die Kamera aus und wieder ein.',
      );
    case 'otherStart':
      return cameraError(
        'UPDATE_OTHER_START',
        'Diese Version muss einmal über die SD-Karte eingebaut werden.',
      );
    case 'damaged':
      return cameraError(
        'UPDATE_DAMAGED',
        'Die Kamera hat alles bekommen und nimmt es nicht als FUREZ an. Es wurde nichts eingebaut.',
      );
  }
}

function incomplete(answer: UpdateAnswer, update: Uint8Array): CameraError {
  return cameraError(
    'UPDATE_INCOMPLETE',
    'Es kommt nicht alles in der Kamera an. Schalte sie aus und wieder ein und versuch es noch einmal. Es wurde nichts eingebaut.',
    `${arrivedBytes(answer, update)} of ${update.length} bytes, state ${answer.state}`,
  );
}
