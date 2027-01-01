/*
 * New photos that come by themselves: the camera reports one, the phone goes into its Wi-Fi and takes it. What is done when
 * is decided here; state/arrivals.ts does it.
 */

/** `closed`: nothing is under way. `permit`: iOS asks for the local network. */
export type ArrivalStage = 'closed' | 'network' | 'permit' | 'pictures';

export interface ArrivalLook {
  stage: ArrivalStage;
  /** The camera has said that one waits. */
  waiting: boolean;
  /** The camera is connected. */
  linked: boolean;
  /** Which one is on its way, of how many, as far as the camera has said so. */
  at: number;
  count: number;
  /** So many have come since the phone went into the camera's Wi-Fi. */
  round: number;
  /** They have come just now. */
  shown: boolean;
}

/** What the first page says about new photos. It is worth more than that the camera is connected. */
export type ArrivalSign = 'comes' | 'came' | 'waits';

export function arrivalSign({ stage, waiting, linked, round, shown }: ArrivalLook): ArrivalSign | undefined {
  if (stage !== 'closed') return 'comes';
  if (shown && round > 0) return 'came';
  return waiting && linked ? 'waits' : undefined;
}

/** So long what has come stays in sight. */
export const SHOWN_MS = 8_000;

/** After a failure there is a pause, and after the last one it is left alone: the photo is safe on the card. */
const PAUSES_MS = [3_000, 15_000] as const;
/** Another attempt would end the same way, or ask somebody again who has just said no. */
const FINAL: readonly string[] = ['NETWORK_DENIED', 'BLUETOOTH_DENIED', 'NO_ROOM'];

/** How often it is tried to bring what waits. */
export class Attempts {
  private failures = 0;
  private notBefore = 0;

  may(now: number): boolean {
    return now >= this.notBefore;
  }

  /** True if somebody has to be told, because only they can change it. */
  failed(kind: string, message: string, now: number): boolean {
    const isFinal = FINAL.includes(kind) || message.includes('abgelehnt');
    const pause = isFinal ? undefined : PAUSES_MS[this.failures];
    this.failures += 1;
    this.notBefore = pause === undefined ? Infinity : now + pause;
    return isFinal;
  }

  /** The camera has reported something, or somebody has opened the app. */
  forgive(): void {
    this.failures = 0;
    this.notBefore = 0;
  }
}
