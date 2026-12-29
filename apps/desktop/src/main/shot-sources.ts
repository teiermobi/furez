import { watch, type FSWatcher } from 'node:fs';
import type { EventName, Events, ShotSourceView } from '../shared/api';
import { cardVolumes, type CardVolume } from './card-media';
import type { AppChooser } from './open-with';
import type { ShotService } from './shots';
import { WIRELESS_SOURCE } from './wireless-media';

/*
 * Where the photo view can read from: the camera over USB or without a cable, and every memory card macOS has mounted
 * (a volume with a DCIM folder). Cards come and go; the window hears of each change at once.
 */

export const CAMERA_SOURCE = 'camera';
/**
 * After a change in /Volumes the cards are looked at twice: once the burst has settled, and once more a little
 * later, because the folder for a new volume appears before its files can be seen.
 */
const SETTLE_MS = [400, 2500] as const;
/** When /Volumes cannot be watched, it is looked at this often instead. */
const POLL_MS = 3000;
/** Names macOS and cameras give a card that was never named. */
const UNNAMED = /^(untitled|no name|unbenannt|ohne titel)( \d+)?$/i;

export interface ShotSourcesDeps {
  camera: ShotService;
  /** The camera without a cable. */
  wireless: ShotService;
  apps: AppChooser;
  /** "/Volumes"; the simulator points it at a folder of its own. */
  volumesRoot: string;
  /** A reader for one card. */
  forCard: (id: string, volume: CardVolume) => ShotService;
  send: <E extends EventName>(name: E, payload: Events[E]) => void;
  log: (message: string) => void;
}

interface Card {
  view: ShotSourceView;
  root: string;
  service: ShotService;
}

export class ShotSources {
  private cards = new Map<string, Card>();
  private watcher: FSWatcher | undefined;
  private poll: ReturnType<typeof setInterval> | undefined;
  private settle: ReturnType<typeof setTimeout>[] = [];
  private scanning: Promise<void> | undefined;
  /** Rescans asked for so far: one asked for while a scan runs gets a scan of its own after it. */
  private requested = 0;

  constructor(private readonly deps: ShotSourcesDeps) {}

  get apps(): AppChooser {
    return this.deps.apps;
  }

  /** Looks for cards once, then follows /Volumes. */
  async start(): Promise<void> {
    await this.rescan();
    try {
      this.watcher = watch(this.deps.volumesRoot, () => {
        this.soon();
      });
      this.watcher.on('error', () => {
        this.watcher?.close();
        this.watcher = undefined;
        this.polling();
      });
    } catch {
      this.polling();
    }
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = undefined;
    clearInterval(this.poll);
    for (const timer of this.settle) clearTimeout(timer);
  }

  /** The camera first, with and without its cable, then the cards by name. */
  list(): ShotSourceView[] {
    return [
      { id: CAMERA_SOURCE, kind: 'camera', name: null },
      { id: WIRELESS_SOURCE, kind: 'wireless', name: null },
      ...[...this.cards.values()].map((card) => card.view),
    ];
  }

  service(id: string): ShotService | undefined {
    if (id === CAMERA_SOURCE) return this.deps.camera;
    return id === WIRELESS_SOURCE ? this.deps.wireless : this.cards.get(id)?.service;
  }

  /** The thumbnails and previews of every source live in one cache. */
  serve(url: string): Promise<Response> {
    return this.deps.camera.serve(url);
  }

  /** Looks at the mounted volumes now; tells the window when the cards changed. Calls that overlap run once more. */
  rescan(): Promise<void> {
    this.requested++;
    this.scanning ??= (async () => {
      try {
        for (let done = 0; done < this.requested;) {
          done = this.requested;
          await this.scan();
        }
      } finally {
        this.scanning = undefined;
      }
    })();
    return this.scanning;
  }

  private async scan(): Promise<void> {
    const volumes = await cardVolumes(this.deps.volumesRoot);
    const next = new Map<string, Card>();
    for (const volume of volumes) {
      const id = `card:${volume.name}`;
      const known = this.cards.get(id);
      next.set(
        id,
        known?.root === volume.root
          ? known
          : {
              view: {
                id,
                kind: 'card',
                name: UNNAMED.test(volume.name) ? null : volume.name,
                volume: volume.name,
              },
              root: volume.root,
              service: this.deps.forCard(id, volume),
            },
      );
    }
    const changed =
      next.size !== this.cards.size || [...next.keys()].some((id) => next.get(id) !== this.cards.get(id));
    this.cards = next;
    if (!changed) return;
    this.deps.log(`Photos: cards: ${volumes.length}`);
    this.deps.send('shots.sources', this.list());
  }

  private soon(): void {
    for (const timer of this.settle) clearTimeout(timer);
    this.settle = SETTLE_MS.map((delay) =>
      setTimeout(() => {
        void this.rescan();
      }, delay),
    );
  }

  private polling(): void {
    if (this.poll) return;
    this.deps.log('Photos: /Volumes is looked at regularly (it cannot be watched).');
    this.poll = setInterval(() => {
      void this.rescan();
    }, POLL_MS);
  }
}
