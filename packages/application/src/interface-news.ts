import {
  changesBetween,
  compareVersions,
  readChanges,
  takeChanges,
  type Clock,
  type VersionChanges,
} from '@frs/domain';
import {
  ReleaseError,
  type InterfacePackage,
  type InterfaceRelease,
  type ReleaseSource,
} from './interface-release';

/** What an app keeps about the interface of the camera. */
export interface InterfaceMemory {
  /** The version on the camera, as it said itself or as somebody saw it there. */
  installed?: { version: string; at: string } | undefined;
  /** The newest public version at the last look. */
  release?: InterfaceRelease | undefined;
  checkedAt?: string | undefined;
  /** changes.json of that version, as it came. */
  changes?: string | undefined;
  /** The newest version somebody has looked at here. */
  seen?: string | undefined;
}

export interface InterfaceMemoryStore {
  get(): Promise<InterfaceMemory>;
  set(memory: InterfaceMemory): Promise<unknown>;
}

/** What the pages show. */
export interface InterfaceNewsState {
  /** A version that the camera does not have yet. */
  version: string | null;
  /** Nobody has looked at it here so far. */
  fresh: boolean;
  /** What the camera would get by it, the newest version first. Empty when that could not be loaded. */
  changes: VersionChanges[];
  /** The version on the camera, once it is known. */
  installed: string | null;
  /** The newest version there is, on the camera or not. */
  newest: string | null;
}

export interface InterfaceNewsDeps {
  releases: ReleaseSource;
  store: InterfaceMemoryStore;
  clock: Clock;
  /** changes.json as it was when the app was built, parsed. */
  bundled: unknown;
  /** Told after every change of what is kept. */
  changed?: () => void;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Tells that there is a new version for the camera, and what is new in it. Looks by itself at most once a day. It only
 * reads: a version is loaded when somebody asks for it, and it is sent when somebody says so.
 */
export class InterfaceNews {
  private queue: Promise<unknown> = Promise.resolve();
  /** The last look that nobody asked for, with or without an answer. */
  private triedAt: number | undefined;

  constructor(private readonly deps: InterfaceNewsDeps) {}

  memory(): Promise<InterfaceMemory> {
    return this.inTurn(() => this.deps.store.get());
  }

  /** `carried`: a version the app has at hand, which can be newer than the last one it has seen online. */
  view(carried?: string): Promise<InterfaceNewsState> {
    return this.inTurn(async () => {
      const memory = await this.deps.store.get();
      const installed = memory.installed?.version;
      const newest = later(memory.release?.version, carried);
      let { seen } = memory;
      // Whoever has just got the app does not need to be told that everything is new.
      if (newest !== undefined && seen === undefined && installed === undefined) {
        seen = newest;
        await this.deps.store.set({ ...memory, seen });
      }
      const unseen = newest !== undefined && (seen === undefined || compareVersions(newest, seen) > 0);
      const version =
        newest !== undefined && (installed === undefined ? unseen : compareVersions(newest, installed) > 0)
          ? newest
          : undefined;
      return {
        version: version ?? null,
        fresh: version !== undefined && unseen,
        changes: version === undefined ? [] : this.changes(memory, version),
        installed: installed ?? null,
        newest: newest ?? null,
      };
    });
  }

  /** Looks for the newest version now. Fails with a ReleaseError. */
  async look(): Promise<void> {
    const release = await this.deps.releases.newest();
    const { changes: before } = await this.memory();
    let changes = before;
    if (release && !tellsAbout(before, release.version)) {
      // Without them the version is still worth telling; the next look tries again.
      const loaded = await this.deps.releases.changes(release.version).catch(() => undefined);
      if (tellsAbout(loaded, release.version)) changes = loaded;
    }
    await this.change((memory) => ({
      ...memory,
      ...(release ? { release } : {}),
      ...(changes === undefined ? {} : { changes }),
      checkedAt: this.deps.clock.now().toISOString(),
    }));
  }

  /** The same when a day has gone by, and never with a failure: without a network it tries again an hour later. */
  async lookOnceADay(): Promise<void> {
    const now = this.deps.clock.now().getTime();
    const { checkedAt } = await this.memory();
    if (!passed(checkedAt === undefined ? undefined : Date.parse(checkedAt), now, DAY_MS)) return;
    if (!passed(this.triedAt, now, HOUR_MS)) return;
    this.triedAt = now;
    await this.look().catch(() => undefined);
  }

  /** The files of the version found by the last look. */
  async download(): Promise<InterfacePackage> {
    const { release } = await this.memory();
    if (!release) throw new ReleaseError('offline', 'no version found so far');
    return this.deps.releases.download(release);
  }

  /** The camera said, or somebody saw on it, which version it has. */
  async onCamera(version: string): Promise<void> {
    if ((await this.memory()).installed?.version === version) return;
    await this.change((memory) => ({
      ...memory,
      installed: { version, at: this.deps.clock.now().toISOString() },
    }));
  }

  /** Nothing is known about the camera any more: it is another one. */
  async forgetCamera(): Promise<void> {
    await this.change((memory) => ({ ...memory, installed: undefined }));
  }

  /** Somebody has looked at what is new in this version. */
  async see(version: string): Promise<void> {
    await this.change((memory) => ({ ...memory, seen: later(memory.seen, version) }));
  }

  private changes(memory: InterfaceMemory, version: string): VersionChanges[] {
    const loaded = tellsAbout(memory.changes, version) ? readChanges(memory.changes ?? '') : undefined;
    return changesBetween(loaded ?? takeChanges(this.deps.bundled) ?? [], memory.installed?.version, version);
  }

  private async change(next: (memory: InterfaceMemory) => InterfaceMemory): Promise<void> {
    await this.inTurn(async () => {
      await this.deps.store.set(next(await this.deps.store.get()));
    });
    this.deps.changed?.();
  }

  /** One after the other: each of them reads what is kept, and writes it again. */
  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

function tellsAbout(changes: string | undefined, version: string): boolean {
  return changes !== undefined && readChanges(changes)?.some((entry) => entry.version === version) === true;
}

function later(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  return compareVersions(a, b) >= 0 ? a : b;
}

/** A clock that was ahead and is right again must not put it off. */
function passed(since: number | undefined, now: number, time: number): boolean {
  return since === undefined || now < since || now - since >= time;
}

/** For the simulators: what is new in the newest version of the file, told of a version that is made up. */
export function simulatedChanges(
  file: { versions: readonly { version: string }[] },
  version: string,
): string {
  const [newest] = file.versions;
  return JSON.stringify({ ...file, versions: [{ ...newest, version }, ...file.versions] });
}
