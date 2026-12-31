import { InterfaceError, type InterfaceNews, type InterfaceNewsState } from '@frs/application';
import { compareVersions, isVersion } from '@frs/domain';
import type { InterfaceCardView, InterfaceStatus, InterfaceStep } from '../../shared/api';
import { messages } from '../../shared/i18n';
import type { InterfaceCards } from './cards';
import type { InterfacePackages } from './packages';

/*
 * The camera interface as the window sees it: which version the app has, which is out there, which is on the card,
 * and which is installed on the camera: seen there by the person, or told by the camera itself when it takes an update
 * without a card (update.ts).
 */

export interface InterfaceServiceDeps {
  packages: InterfacePackages;
  cards: InterfaceCards;
  /** What is known about the versions out there and the one on the camera. */
  news: InterfaceNews;
  /** Told while a card is written. */
  step: (step: InterfaceStep) => void;
  log: (message: string) => void;
}

export class InterfaceService {
  private writing = false;

  constructor(private readonly deps: InterfaceServiceDeps) {}

  async status(): Promise<InterfaceStatus> {
    const memory = await this.deps.news.memory();
    const [available] = await this.deps.packages.versions();
    const untested = await this.deps.packages.untested();
    // While a card is written it comes and goes; the window keeps what it had.
    const cards = this.writing ? [] : await this.deps.cards.list();
    const newer = memory.release && isNewer(memory.release.version, available) ? memory.release : undefined;
    return {
      available: available ?? null,
      untested: untested ?? null,
      online: newer ? { version: newer.version, size: newer.size } : null,
      checkedAt: memory.checkedAt ?? null,
      installed: memory.installed ?? null,
      cards: cards.map((card): InterfaceCardView => ({
        id: card.id,
        name: card.id,
        version: card.version ?? null,
        ahead: isAhead(card.version, available),
        problem: (available === undefined ? undefined : this.deps.cards.problem(card, available)) ?? null,
      })),
    };
  }

  /** Whether there is a version the camera does not have yet, and what is new in it. */
  async news(): Promise<InterfaceNewsState> {
    const [available] = await this.deps.packages.versions();
    return this.deps.news.view(available);
  }

  /** Looks for a newer public version. */
  async check(): Promise<InterfaceStatus> {
    await this.deps.news.look();
    return this.status();
  }

  /** The same by itself, at most once an hour. */
  checkByItself(): Promise<void> {
    return this.deps.news.lookByItself();
  }

  /** Somebody has read what is new in this version. */
  see(version: string): Promise<void> {
    return this.deps.news.see(version);
  }

  /** A public version that is newer than all this app has at hand. */
  async online(): Promise<string | undefined> {
    const { release } = await this.deps.news.memory();
    const [available] = await this.deps.packages.versions();
    return release && isNewer(release.version, available) ? release.version : undefined;
  }

  /** Fetches the newer version found by `check` and keeps it after every check passed. */
  async download(): Promise<InterfaceStatus> {
    if ((await this.online()) === undefined) throw new InterfaceError(messages.interface.noNewer);
    const found = await this.deps.news.download();
    await this.deps.packages.keep(found);
    this.deps.log(`Interface ${found.version}: loaded and checked`);
    return this.status();
  }

  async write(cardId: string): Promise<{ version: string; ejected: boolean; kept: number }> {
    if (this.writing) throw new InterfaceError(messages.interface.alreadyWriting);
    this.writing = true;
    try {
      const [version] = await this.deps.packages.versions();
      if (version === undefined) throw new InterfaceError(messages.interface.noVersion);
      const found = await this.deps.packages.load(version);
      const card = (await this.deps.cards.list()).find((entry) => entry.id === cardId);
      if (isAhead(card?.version, version))
        throw new InterfaceError(messages.interface.cardNewer, card?.version);
      const outcome = await this.deps.cards.write(cardId, found, this.deps.step);
      this.deps.log(`Interface ${version}: written to a card and checked`);
      return { version, ...outcome };
    } finally {
      this.writing = false;
    }
  }

  /** The camera itself said which version runs on it. */
  heard(version: string): Promise<void> {
    return this.deps.news.onCamera(version);
  }

  /** The person saw "Eingebaut" on the camera. */
  async confirm(version: string): Promise<InterfaceStatus> {
    await this.deps.news.onCamera(version);
    return this.status();
  }
}

/** A card may already hold a version this app does not offer; it is never put back to an older one. */
function isAhead(onCard: string | undefined, available: string | undefined): boolean {
  return onCard !== undefined && isVersion(onCard) && isNewer(onCard, available);
}

function isNewer(version: string, than: string | undefined): boolean {
  return than === undefined || compareVersions(version, than) > 0;
}
