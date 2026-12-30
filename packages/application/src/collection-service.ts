import {
  collectionSections,
  readCollection,
  takeCollection,
  type Clock,
  type Collection,
  type CollectionEntry,
  type CollectionSection,
} from '@frs/domain';
import { downloadText, type OpenUrl } from './download';

export const COLLECTION_URL =
  'https://raw.githubusercontent.com/teiermobi/furez/main/recipes/collection.json';

/** Some hundred recipes; ours has 20 kB. */
const LARGEST_FILE = 512 * 1024;
const PATIENCE_MS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What an app keeps of the collection. */
export interface CollectionMemory {
  /** The last file from the repository that could be read, as it came. */
  file?: string | undefined;
  /** When it was last asked for, with or without an answer. */
  askedAt?: string | undefined;
  /** The recipes that are not new any more. Missing until the collection has been there once. */
  seen?: string[] | undefined;
}

export interface CollectionStore {
  get(): Promise<CollectionMemory>;
  set(memory: CollectionMemory): Promise<unknown>;
}

/** What the pages show. */
export interface CollectionState {
  sections: CollectionSection[];
  /** The ids that have come since the person last looked. */
  fresh: string[];
}

export interface CollectionDeps {
  /** The file as it was when the app was built, parsed. */
  bundled: unknown;
  store: CollectionStore;
  open: OpenUrl;
  clock: Clock;
}

/**
 * The recipe collection: there from the first start and without a network, and a newer state once a day. It only ever
 * gives; nothing here touches the person's own recipes.
 */
export class CollectionService {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: CollectionDeps) {}

  view(): Promise<CollectionState> {
    return this.inTurn(async () => {
      const memory = await this.deps.store.get();
      const collection = this.newest(memory);
      const ids = collection.recipes.map(({ id }) => id);
      // Whoever sees it for the first time does not need to be told that everything is new.
      if (!memory.seen) await this.deps.store.set({ ...memory, seen: ids });
      const seen = new Set(memory.seen ?? ids);
      return { sections: collectionSections(collection), fresh: ids.filter((id) => !seen.has(id)) };
    });
  }

  async entry(id: string): Promise<CollectionEntry | undefined> {
    return this.newest(await this.deps.store.get()).recipes.find((recipe) => recipe.id === id);
  }

  /** The person has looked at these. */
  see(ids: readonly string[]): Promise<void> {
    return this.inTurn(async () => {
      const memory = await this.deps.store.get();
      await this.deps.store.set({ ...memory, seen: [...new Set([...(memory.seen ?? []), ...ids])] });
    });
  }

  /** Looks for a newer state, at most once a day. True when there is something else to show now. Never fails. */
  async refresh(): Promise<boolean> {
    if (!(await this.inTurn(() => this.mayAsk()))) return false;
    // Outside the queue: the pages do not wait for the network.
    const file = await downloadText(this.deps.open, COLLECTION_URL, {
      bytes: LARGEST_FILE,
      milliseconds: PATIENCE_MS,
    }).catch(() => undefined);
    if (file === undefined || !readCollection(file).ok) return false;
    return this.inTurn(async () => {
      const memory = await this.deps.store.get();
      const next = { ...memory, file };
      await this.deps.store.set(next);
      return JSON.stringify(this.newest(next)) !== JSON.stringify(this.newest(memory));
    });
  }

  /** Whether a day has gone by since the last time; if so, a new one begins. */
  private async mayAsk(): Promise<boolean> {
    const memory = await this.deps.store.get();
    const now = this.deps.clock.now();
    const since = memory.askedAt === undefined ? DAY_MS : now.getTime() - Date.parse(memory.askedAt);
    // A clock that was ahead and is right again must not put it off.
    if (since >= 0 && since < DAY_MS) return false;
    await this.deps.store.set({ ...memory, askedAt: now.toISOString() });
    return true;
  }

  /** An app that was updated may carry a later state than the one it once loaded. */
  private newest({ file }: CollectionMemory): Collection {
    const bundled = this.bundled();
    const loaded = file === undefined ? undefined : readCollection(file);
    return loaded?.ok && loaded.value.updated >= bundled.updated ? loaded.value : bundled;
  }

  private carried: Collection | undefined;
  private bundled(): Collection {
    if (this.carried) return this.carried;
    const read = takeCollection(this.deps.bundled);
    this.carried = read.ok ? read.value : { updated: '', groups: [], recipes: [] };
    return this.carried;
  }

  /** One after the other: each of them reads what is kept, and writes it again. */
  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
