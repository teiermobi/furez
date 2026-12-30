import { InterfaceReleases } from '@frs/application';
import { madeUpInterface } from '@frs/domain';
import { fetch } from 'expo/fetch';
import { inflateRaw } from '../core/zlib';

/** Where the newest FUREZ for the camera comes from. Nobody is asked before somebody opens the page about it. */
export interface Releases {
  newest(): Promise<{ version: string } | undefined>;
  /** FUREZ.BIN of the version that `newest` found, checked byte for byte. */
  fetch(): Promise<Uint8Array>;
}

class PublicReleases implements Releases {
  private readonly releases = new InterfaceReleases(fetch, inflateRaw);
  private found: Awaited<ReturnType<InterfaceReleases['newest']>>;

  async newest(): Promise<{ version: string } | undefined> {
    this.found = await this.releases.newest();
    return this.found;
  }

  async fetch(): Promise<Uint8Array> {
    if (!this.found) throw new Error('nothing to fetch');
    return (await this.releases.download(this.found)).files['FUREZ.BIN'];
  }
}

/** Test builds: one made-up version that runs nowhere, as large as a real one. */
const SIMULATED = { version: '1.2.1', name: 'FUREZ', program: 24_000, piece: 66_000 };

const simulatedReleases: Releases = {
  newest: () => Promise.resolve({ version: SIMULATED.version }),
  fetch: () => Promise.resolve(madeUpInterface(SIMULATED)),
};

export const releases =
  process.env.EXPO_PUBLIC_SIMULATED_COLLECTION === '1' ? simulatedReleases : new PublicReleases();
