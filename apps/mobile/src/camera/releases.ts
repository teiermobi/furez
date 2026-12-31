import { InterfaceReleases, simulatedChanges, type PackageFile, type ReleaseSource } from '@frs/application';
import changes from '@frs/changes';
import { madeUpInterface } from '@frs/domain';
import { fetch } from 'expo/fetch';
import { inflateRaw } from '../core/zlib';

/** Test builds: one made-up version that runs nowhere, as large as a real one. */
const SIMULATED = { version: '1.2.1', name: 'FUREZ', program: 24_000, piece: 66_000 };

/** The first look finds what runs on the simulated camera, so that the next version comes as something new. */
let looks = 0;

const simulatedReleases: ReleaseSource = {
  newest: () => {
    looks += 1;
    return Promise.resolve({
      version: looks === 1 ? '1.2.0' : SIMULATED.version,
      url: '',
      size: 0,
      sha256: '',
    });
  },
  changes: (version) => Promise.resolve(simulatedChanges(changes, version)),
  download: ({ version }) => {
    const none = new Uint8Array(0);
    const files: Record<PackageFile, Uint8Array> = {
      'FUREZ.BIN': madeUpInterface(SIMULATED),
      'FUJIMOD.BIN': none,
      'marble_init.bin': none,
    };
    return Promise.resolve({ version, files });
  },
};

/** Where the newest FUREZ for the camera comes from. */
export const releases =
  process.env.EXPO_PUBLIC_SIMULATED_COLLECTION === '1'
    ? simulatedReleases
    : new InterfaceReleases(fetch, inflateRaw);
