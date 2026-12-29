import type { InterfaceCardView, InterfaceStatus, InterfaceStep } from '../../shared/api';
import type { InterfaceCards } from './cards';
import { compareVersions, InterfaceError, isVersion } from './format';
import type { InterfacePackages } from './packages';
import type { InterfaceRelease, InterfaceReleases } from './releases';

/*
 * The camera interface as the window sees it: which version the app has, which is out there, which is on the card,
 * and which the person has seen installed on the camera (the camera itself does not tell over USB).
 */

export interface InterfaceMemory {
  /** What the person confirmed after "Eingebaut" on the camera. */
  installed?: { version: string; at: string };
  /** The newest public version at the last look. */
  release?: InterfaceRelease;
  checkedAt?: string;
}

export interface InterfaceServiceDeps {
  packages: InterfacePackages;
  cards: InterfaceCards;
  releases: InterfaceReleases;
  memory: { get(): Promise<InterfaceMemory>; set(next: InterfaceMemory): Promise<InterfaceMemory> };
  now: () => Date;
  /** Told while a card is written. */
  step: (step: InterfaceStep) => void;
  log: (message: string) => void;
}

export class InterfaceService {
  private writing = false;

  constructor(private readonly deps: InterfaceServiceDeps) {}

  async status(): Promise<InterfaceStatus> {
    const memory = await this.deps.memory.get();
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

  /** Looks for a newer public version. */
  async check(): Promise<InterfaceStatus> {
    const release = await this.deps.releases.newest();
    const memory = await this.deps.memory.get();
    await this.deps.memory.set({
      ...(memory.installed ? { installed: memory.installed } : {}),
      ...(release ? { release } : {}),
      checkedAt: this.deps.now().toISOString(),
    });
    return this.status();
  }

  /** Fetches the newer version found by `check` and keeps it after every check passed. */
  async download(): Promise<InterfaceStatus> {
    const { release } = await this.deps.memory.get();
    const [available] = await this.deps.packages.versions();
    if (!release || !isNewer(release.version, available))
      throw new InterfaceError('Es gibt gerade keine neuere Version.');
    await this.deps.packages.keep(await this.deps.releases.download(release));
    this.deps.log(`Oberfläche ${release.version}: geladen und geprüft`);
    return this.status();
  }

  async write(cardId: string): Promise<{ version: string; ejected: boolean; kept: number }> {
    if (this.writing) throw new InterfaceError('Es wird schon eine Karte beschrieben.');
    this.writing = true;
    try {
      const [version] = await this.deps.packages.versions();
      if (version === undefined) throw new InterfaceError('Es ist keine Version der Oberfläche da.');
      const found = await this.deps.packages.load(version);
      const card = (await this.deps.cards.list()).find((entry) => entry.id === cardId);
      if (isAhead(card?.version, version))
        throw new InterfaceError('Auf dieser Karte ist schon eine neuere Version.', card?.version);
      const outcome = await this.deps.cards.write(cardId, found, this.deps.step);
      this.deps.log(`Oberfläche ${version}: auf Karte geschrieben und geprüft`);
      return { version, ...outcome };
    } finally {
      this.writing = false;
    }
  }

  /** The person saw "Eingebaut" on the camera. */
  async confirm(version: string): Promise<InterfaceStatus> {
    const memory = await this.deps.memory.get();
    await this.deps.memory.set({ ...memory, installed: { version, at: this.deps.now().toISOString() } });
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
