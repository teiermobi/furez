import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventName, Events } from '../shared/api';
import { AppChooser } from './open-with';
import { ShotSources } from './shot-sources';
import type { ShotService } from './shots';

describe('ShotSources', () => {
  let volumes: string;
  let sent: Events['shots.sources'][];
  let made: string[];
  let sources: ShotSources;
  const camera = { camera: true } as unknown as ShotService;
  const wireless = { wireless: true } as unknown as ShotService;

  beforeEach(async () => {
    volumes = await mkdtemp(path.join(os.tmpdir(), 'furez-volumes-'));
    sent = [];
    made = [];
    sources = new ShotSources({
      camera,
      wireless,
      apps: new AppChooser(volumes, () => undefined),
      volumesRoot: volumes,
      forCard: (id) => {
        made.push(id);
        return { card: id } as unknown as ShotService;
      },
      send: <E extends EventName>(name: E, payload: Events[E]) => {
        if (name === 'shots.sources') sent.push(payload as Events['shots.sources']);
      },
      log: () => undefined,
    });
  });

  afterEach(async () => {
    sources.stop();
    await rm(volumes, { recursive: true, force: true });
  });

  it('has the camera, and a card for every volume with DCIM, named for people', async () => {
    await sources.rescan();
    expect(sources.list()).toEqual([
      { id: 'camera', kind: 'camera', name: null },
      { id: 'wireless', kind: 'wireless', name: null },
    ]);
    expect(sent).toEqual([]);
    await mkdir(path.join(volumes, 'Untitled', 'DCIM'), { recursive: true });
    await mkdir(path.join(volumes, 'Reise', 'DCIM'), { recursive: true });
    await sources.rescan();
    expect(sources.list().map((source) => [source.id, source.name])).toEqual([
      ['camera', null],
      ['wireless', null],
      ['card:Reise', 'Reise'],
      ['card:Untitled', null],
    ]);
    expect(sent).toHaveLength(1);
    expect(sources.service('camera')).toBe(camera);
    expect(sources.service('card:Untitled')).toEqual({ card: 'card:Untitled' });
  });

  it('keeps a card that stays, and lets one go that was taken out', async () => {
    await mkdir(path.join(volumes, 'Untitled', 'DCIM'), { recursive: true });
    await sources.rescan();
    const first = sources.service('card:Untitled');
    await sources.rescan();
    expect(sources.service('card:Untitled')).toBe(first);
    expect(made).toEqual(['card:Untitled']);
    expect(sent).toHaveLength(1);
    await rm(path.join(volumes, 'Untitled'), { recursive: true });
    await sources.rescan();
    expect(sources.service('card:Untitled')).toBeUndefined();
    expect(sent.at(-1)).toEqual([
      { id: 'camera', kind: 'camera', name: null },
      { id: 'wireless', kind: 'wireless', name: null },
    ]);
    expect(sources.service('card:../../etc')).toBeUndefined();
  });

  it('notices a card being put in by itself', { timeout: 10_000 }, async () => {
    await sources.start();
    await mkdir(path.join(volumes, 'Untitled', 'DCIM'), { recursive: true });
    // macOS starts delivering folder events a moment after watch() returns, later still under load, so the mkdir
    // above can go unreported. Touching the folder until the card shows up keeps this a test of the watcher (no
    // rescan is called here) without depending on that start-up moment. Dot names are no cards.
    let poke = 0;
    await vi.waitFor(
      async () => {
        if (sent.length === 0) await writeFile(path.join(volumes, `.poke-${String((poke += 1))}`), '');
        expect(sent.at(-1)?.map((source) => source.id)).toEqual(['camera', 'wireless', 'card:Untitled']);
      },
      { timeout: 8000, interval: 500 },
    );
  });
});
