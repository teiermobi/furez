import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import file from '../../../recipes/collection.json';
import {
  COLLECTION_URL,
  CollectionService,
  type CollectionMemory,
  type CollectionStore,
} from './collection-service';
import type { OpenUrl } from './download';
import { simulatedRepository } from './simulated-collection';

/** The file as it could be some days later. */
const later = (changes: object = {}): string =>
  JSON.stringify({
    ...file,
    updated: '2027-01-05',
    recipes: [...file.recipes, { ...file.recipes[0], id: 'first-snow', added: '2027-01-05' }],
    ...changes,
  });

class Store implements CollectionStore {
  constructor(public memory: CollectionMemory = {}) {}
  get(): Promise<CollectionMemory> {
    return Promise.resolve(this.memory);
  }
  set(memory: CollectionMemory): Promise<void> {
    this.memory = memory;
    return Promise.resolve();
  }
}

/** An answer in pieces of so many bytes. */
function answer(text: string, { ok = true, piece = 1000 } = {}) {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  let pieces = 0;
  return {
    read: () => pieces,
    opened: {
      ok,
      body: {
        getReader: () => ({
          read: () => {
            if (at >= bytes.length) return Promise.resolve({ done: true });
            const value = bytes.slice(at, at + piece);
            at += piece;
            pieces += 1;
            return Promise.resolve({ done: false, value });
          },
        }),
      },
    },
  };
}

let now = new Date('2027-01-06T08:00:00Z');
const hoursLater = (hours: number): void => {
  now = new Date(now.getTime() + hours * 3_600_000);
};
beforeEach(() => {
  now = new Date('2027-01-06T08:00:00Z');
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(text: string | (() => ReturnType<OpenUrl>), store = new Store()) {
  const open = vi.fn<OpenUrl>(typeof text === 'string' ? () => Promise.resolve(answer(text).opened) : text);
  const service = new CollectionService({ bundled: file, store, open, clock: { now: () => now } });
  const ids = async () =>
    (await service.view()).sections.flatMap(({ recipes }) => recipes.map(({ id }) => id));
  return { service, store, open, ids };
}

describe('the collection', () => {
  it('is there without a network, and nothing of it is new at first', async () => {
    const { service, ids } = setup(() => Promise.reject(new Error('offline')));
    expect(await service.refresh()).toBe(false);
    expect(await ids()).toEqual(file.recipes.map(({ id }) => id));
    expect((await service.view()).fresh).toEqual([]);
    expect((await service.entry('golden-hour'))?.name.en).toBe('Golden Hour');
    expect(await service.entry('nothing')).toBeUndefined();
  });

  it('shows what was added as new, until someone has looked', async () => {
    const { service, ids } = setup(later());
    await service.view();
    expect(await service.refresh()).toBe(true);
    expect(await ids()).toContain('first-snow');
    expect((await service.view()).fresh).toEqual(['first-snow']);
    await service.see(['first-snow']);
    expect((await service.view()).fresh).toEqual([]);
  });

  it('finds one recipe more in the simulators', async () => {
    const { service } = setup(simulatedRepository(file) as () => ReturnType<OpenUrl>);
    await service.view();
    expect(await service.refresh()).toBe(true);
    expect((await service.view()).fresh).toEqual(['first-snow']);
  });

  it('asks once a day and no more, and says nothing about the person', async () => {
    const { service, open } = setup(later());
    await Promise.all([service.refresh(), service.refresh()]);
    hoursLater(23);
    await service.refresh();
    expect(open).toHaveBeenCalledTimes(1);
    const [url, { headers, credentials }] = open.mock.calls[0]!;
    expect([url, credentials]).toEqual([COLLECTION_URL, 'omit']);
    expect(headers).toEqual({ Accept: 'application/json', 'Accept-Language': '*', 'User-Agent': 'FUREZ' });
    hoursLater(2);
    expect(await service.refresh()).toBe(false);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('asks again when the clock was ahead', async () => {
    const { service, open } = setup(later(), new Store({ askedAt: '2031-01-01T00:00:00Z' }));
    await service.refresh();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('keeps the last good state whatever comes', async () => {
    const answers = [
      later(),
      'not found',
      later({ schemaVersion: 2 }),
      later({ recipes: [] }),
      later().slice(0, 9000),
    ];
    const { service, ids } = setup(() => Promise.resolve(answer(answers.shift() ?? '').opened));
    await service.view();
    await service.refresh();
    for (let day = 0; day < 4; day++) {
      hoursLater(25);
      expect(await service.refresh()).toBe(false);
      expect(await ids()).toContain('first-snow');
    }
  });

  it('goes with the app when that carries a later state than the one once loaded', async () => {
    const old = JSON.stringify({ ...file, updated: '2026-01-01', recipes: file.recipes.slice(0, 2) });
    const { service, ids } = setup(old, new Store({ file: old, seen: ['golden-hour', 'clear-coast'] }));
    expect(await ids()).toHaveLength(file.recipes.length);
    expect((await service.view()).fresh).toHaveLength(file.recipes.length - 2);
    expect(await service.refresh()).toBe(false);
  });

  it('reads no further once a file is too long', async () => {
    const long = answer('x'.repeat(3_000_000), { piece: 100_000 });
    const { service, store } = setup(() => Promise.resolve(long.opened));
    expect(await service.refresh()).toBe(false);
    expect(long.read()).toBe(6);
    expect(store.memory.file).toBeUndefined();
  });

  it('gives up after ten seconds, and the pages do not wait for it', async () => {
    vi.useFakeTimers();
    let signal: { readonly aborted: boolean } | undefined;
    const store = new Store();
    const service = new CollectionService({
      bundled: file,
      store,
      clock: { now: () => now },
      open: (_, init) => {
        signal = init.signal;
        return new Promise(() => undefined);
      },
    });
    const refreshed = service.refresh();
    await vi.advanceTimersByTimeAsync(5000);
    expect((await service.view()).sections).not.toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await refreshed).toBe(false);
    expect(signal?.aborted).toBe(true);
  });
});
