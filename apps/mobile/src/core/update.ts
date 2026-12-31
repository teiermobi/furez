import type { UpdateAnswer } from '@frs/domain';
import { compareVersions, FIRST_RECEIVER } from '@frs/domain';
import { ReleaseError } from '@frs/application';
import type { Strings } from '../i18n/strings';

/** A FUREZ for the camera: the newest public one, or one from a file. */
export interface Offer {
  version: string;
  file: boolean;
}

/** What the page about a new version shows. */
export type UpdatePage =
  'news' | 'connect' | 'ask' | 'ready' | 'sending' | 'confirm' | 'writing' | 'written' | 'failed' | 'later';

export function updatePage({
  answer,
  connected,
  sending,
  news,
  bringing,
}: {
  answer: UpdateAnswer | undefined;
  connected: boolean;
  sending: boolean;
  /** There is a public version that the camera does not have, and no file was chosen instead. */
  news: boolean;
  /** Somebody wants it on the camera, and it is not on its way yet. */
  bringing: boolean;
}): UpdatePage {
  if (sending || (bringing && connected)) return 'sending';
  switch (answer?.state) {
    // Whatever the camera was asked on its screen, it still is when the connection is gone.
    case 'offered':
      return 'confirm';
    case 'writing':
    case 'written':
    case 'failed':
    case 'later':
      return answer.state;
    default:
      if (news && !bringing) return 'news';
      return !connected ? 'connect' : answer ? 'ready' : 'ask';
  }
}

export interface Verdict {
  /** Older than, the same as, or newer than what runs on the camera. */
  step: -1 | 0 | 1;
  /** The public version only ever goes forward; whoever chose a file knows what for. */
  sendable: boolean;
  /** After it the camera takes no update without a card. */
  noWayBack: boolean;
}

export function judge(offer: Offer, runs: string): Verdict {
  const step = Math.sign(compareVersions(offer.version, runs)) as Verdict['step'];
  return {
    step,
    sendable: offer.file || step > 0,
    noWayBack: compareVersions(offer.version, FIRST_RECEIVER) < 0,
  };
}

/** Why the newest version could not be looked up or fetched. */
export function releaseProblemText(error: unknown, t: Strings): string {
  const problem = error instanceof ReleaseError ? error.problem : 'damaged';
  return problem === 'offline' || problem === 'noAnswer' ? t.update.offline : t.update.damagedDownload;
}
