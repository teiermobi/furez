import type { BluetoothState, CameraError, CameraErrorKind } from '@frs/application';
import type { Result } from '@frs/domain';

/**
 * What the app knows about the camera it has been paired with.
 *
 * - `idle`: nobody calls it.
 * - `calling`: it is being called, or is just answering.
 * - `silent`: it does not answer, so it is off or too far away. The call goes on.
 * - `here`: connected.
 * - `bluetoothOff`, `notAllowed`: the phone itself is in the way.
 * - `refused`: calling again would not help, somebody has to do something first. Without a problem: the phone has no
 *   camera to call.
 */
export type LinkPhase = 'idle' | 'calling' | 'silent' | 'here' | 'bluetoothOff' | 'notAllowed' | 'refused';

/** What the phone can do about a camera. */
export interface LinkDeps {
  /** False as long as iOS would ask somebody for permission: the app asks for that only when they want something. */
  allowed: () => boolean;
  /** Somebody would like the camera to be connected. Otherwise it is only looked after. */
  wanted: () => boolean;
  /** The camera paired before, if the phone still knows it. */
  known: () => Promise<string | undefined>;
  /** Waits for it without a limit, until `hangUp`. */
  call: (id: string, silence: (silent: boolean) => void) => Promise<Result<unknown, CameraError>>;
  /** Ends a call that waits, and the connection. */
  hangUp: () => Promise<void>;
  look: () => Promise<BluetoothState | undefined>;
  changed: (phase: LinkPhase, problem: CameraError | undefined) => void;
  now: () => number;
}

/** Another call would end the same way. Everything else is tried again. */
const FINAL: readonly CameraErrorKind[] = ['PAIRING_FAILED', 'UNSUPPORTED_CAMERA', 'INTERNAL'];
/**
 * A camera that is just waking up can look as if it had forgotten this phone, and knows it at the next call. What it says so
 * many times in a row is true.
 */
const BELIEVED = 2;
/** A camera that answers and hangs up, again and again, gets more and more time. */
const PAUSES_MS = [2_000, 5_000, 15_000, 30_000] as const;

/**
 * Keeps the camera connected while somebody looks at the app, without a question, a search or a message: iOS connects as
 * soon as the camera is switched on. It only holds the connection. What the camera is asked, and when, is up to the pages.
 */
export class Keeper {
  private phase: LinkPhase = 'idle';
  private problem: CameraError | undefined;
  private calling: Promise<void> | undefined;
  /** The call that is under way was ended from here. */
  private ending = false;
  private failures = 0;
  private refusals = 0;
  private notBefore = 0;
  /** Whoever waits until a call is answered or taken for unanswered. */
  private readonly curious = new Set<() => void>();
  private tending: Promise<void> | undefined;

  constructor(private readonly deps: LinkDeps) {}

  /** Looks after the connection, and calls the camera when it is not there. Comes again and again, and does no harm. */
  tend(): Promise<void> {
    this.tending ??= this.lookAfter().finally(() => {
      this.tending = undefined;
    });
    return this.tending;
  }

  private async lookAfter(): Promise<void> {
    if (this.calling || this.phase === 'refused') return;
    if (!this.deps.allowed()) {
      this.enter('notAllowed');
      return;
    }
    const state = await this.deps.look();
    if (!state || this.isCalling()) return;
    if (state.camera) {
      this.failures = 0;
      this.enter('here');
      return;
    }
    if (state.power === 'off' || state.power === 'denied') {
      this.enter(state.power === 'off' ? 'bluetoothOff' : 'notAllowed');
      return;
    }
    if (!this.deps.wanted()) {
      this.enter('idle');
      return;
    }
    if (state.power !== 'on' || this.deps.now() < this.notBefore) return;
    const id = await this.deps.known();
    if (this.isCalling()) return;
    if (id === undefined) {
      this.enter('refused');
      return;
    }
    this.ending = false;
    // A camera that was silent before is taken for that until it answers.
    if (this.phase !== 'silent') this.enter('calling');
    this.calling = this.call(id).finally(() => {
      this.calling = undefined;
    });
  }

  private async call(id: string): Promise<void> {
    const answer = await this.deps.call(id, (silent) => {
      if (!this.ending) this.enter(silent ? 'silent' : 'calling');
    });
    if (answer.ok) {
      this.failures = 0;
      this.refusals = 0;
      this.enter('here');
      return;
    }
    const { kind } = answer.error;
    if (!this.ending) this.refusals = kind === 'PAIRING_FAILED' ? this.refusals + 1 : 0;
    const isBelieved = kind !== 'PAIRING_FAILED' || this.refusals >= BELIEVED;
    if (this.ending) this.enter('idle');
    else if (kind === 'BLUETOOTH_OFF') this.enter('bluetoothOff');
    else if (kind === 'BLUETOOTH_DENIED') this.enter('notAllowed');
    else if (FINAL.includes(kind) && isBelieved) this.enter('refused', answer.error);
    else {
      const pause = PAUSES_MS[Math.min(this.failures, PAUSES_MS.length - 1)] ?? 0;
      this.failures += 1;
      this.notBefore = this.deps.now() + pause;
      this.enter('silent');
    }
  }

  /** It may have begun while something else was asked. */
  private isCalling(): boolean {
    return this.calling !== undefined;
  }

  /**
   * Somebody wants the connection for something. A call the camera is just answering is let through, which is faster than
   * a new one; a call into silence ends. Says whether the camera was silent.
   */
  async makeRoom(): Promise<boolean> {
    await this.tending;
    if (this.calling && this.phase === 'calling') {
      await new Promise<void>((resolve) => this.curious.add(resolve));
    }
    const silent = this.phase === 'silent';
    await this.stop();
    return silent;
  }

  /** Nobody looks any more, or another camera is taken. A connection that is up stays. */
  async stop(): Promise<void> {
    await this.tending;
    if (!this.calling) return;
    this.ending = true;
    await this.deps.hangUp();
    await this.calling;
  }

  /** Something has changed about what was in the way: somebody tries again by hand, or the app was opened anew. */
  forgive(): void {
    this.failures = 0;
    this.refusals = 0;
    this.notBefore = 0;
    if (!this.calling && this.phase !== 'here') this.enter('idle');
  }

  private enter(phase: LinkPhase, problem?: CameraError): void {
    const same = phase === this.phase && problem === this.problem;
    this.phase = phase;
    this.problem = problem;
    if (phase !== 'calling') {
      for (const tell of this.curious) tell();
      this.curious.clear();
    }
    if (!same) this.deps.changed(phase, problem);
  }
}

/** What the first page says about the camera. */
export type CameraSign = Exclude<LinkPhase, 'idle'> | 'letGo';

/** Nothing for somebody who has no camera yet, or whose app was just opened: a word that changes at once is no help. */
export function cameraSign(input: {
  paired: boolean;
  phase: LinkPhase;
  connected: boolean;
  /** Its photos are open, over its own Wi-Fi. */
  photos: boolean;
  letGo: boolean;
}): CameraSign | undefined {
  if (!input.paired) return undefined;
  if (input.connected || input.photos) return 'here';
  if (input.letGo) return 'letGo';
  return input.phase === 'idle' || input.phase === 'here' ? undefined : input.phase;
}
