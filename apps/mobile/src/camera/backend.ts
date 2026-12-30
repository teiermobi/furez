import {
  BluetoothService,
  SimulatedBluetooth,
  SimulatedCamera,
  UpdateService,
  type BackupStore,
  type BluetoothMemory,
  type BluetoothPort,
  type BluetoothStep,
  type Journal,
  type UpdateProgress,
  webCryptoHasher,
} from '@frs/application';
import { parseBankMap, parseFsMap, type Clock, type IdSource } from '@frs/domain';
import bankMapFile from '@frs/domain/maps/bank-map.x-e5.json';
import fsMapFile from '@frs/domain/maps/fs-map.x-e5.json';
import { cameraLink } from '../../modules/camera-link';
import type { Folder } from '../core/folder';
import { MemoryFolder } from '../core/folder';
import { REASON_CODES } from '../core/reasons';
import { FolderBackupStore, FolderJournal, FolderTrust } from '../core/stores';
import { zlib } from '../core/zlib';
import { DeviceFolder } from '../storage/device-folder';
import { nativeBluetooth } from './native-bluetooth';
import { realPhotos, type PhotoSource } from './photo-source';
import { SimulatedPhotos } from './simulated-photos';

/** Test builds only: `npm run ios:sim`. */
export const CAN_SIMULATE = __DEV__ || process.env.EXPO_PUBLIC_SIMULATED_CAMERA === '1';

/** Milliseconds per step of the simulated camera, so that progress can be seen. */
const LATENCY = 110;
/** The FUREZ on it: it takes the next one without a card. */
const SIMULATED_INTERFACE = '1.2.0';
/** So long it writes into its memory. */
const WRITING_MS = 4000;
/** So often the simulated camera is asked before its menu is closed. */
const MENU_ASKS = 3;

/** The camera as the app uses it, with what belongs to it. The simulated one keeps nothing and shares nothing. */
export interface Backend {
  available: boolean;
  service: BluetoothService;
  /** A new FUREZ for the camera, over the same connection. */
  update: UpdateService;
  backups: BackupStore;
  journal: Journal;
  trust: BluetoothMemory;
  /** The camera connected last: it is asked directly before anything is searched. */
  remembered: () => Promise<string | undefined>;
  photos: PhotoSource | undefined;
  /** Switches the simulated camera off and on. */
  powerCycle?: () => void;
  /** Presses MENU/OK on the simulated camera, where its page about a new version asks for it. */
  pressOk?: () => void;
}

interface Deps {
  clock: Clock;
  ids: IdSource;
  step: (step: BluetoothStep) => void;
  progress: (progress: UpdateProgress) => void;
  /** For the log a person can copy: lengths and places in the file, never a value. */
  note: (line: string) => void;
}

function backend(
  folder: Folder,
  bluetooth: BluetoothPort,
  available: boolean,
  deps: Deps,
): Omit<Backend, 'photos'> {
  const backups = new FolderBackupStore(folder);
  const journal = new FolderJournal(folder);
  const trust = new FolderTrust(folder);
  const service = new BluetoothService({
    ...deps,
    bluetooth,
    compressor: zlib,
    backups,
    journal,
    trust,
    fsMap: parseFsMap(fsMapFile),
    bankMap: parseBankMap(bankMapFile),
    withoutUsb: { hasher: webCryptoHasher },
    reasons: REASON_CODES,
  });
  const update = new UpdateService({
    through: (work) => service.forUpdate(work),
    progress: deps.progress,
  });
  const remembered = async (): Promise<string | undefined> => {
    const state = await bluetooth.state();
    return state.ok ? state.value.known : undefined;
  };
  return { available, service, update, backups, journal, trust, remembered };
}

export function realCamera(deps: Deps): Backend {
  const folder = cameraLink ? new DeviceFolder(cameraLink.privateFolder()) : new MemoryFolder();
  return { ...backend(folder, nativeBluetooth(cameraLink), cameraLink !== null, deps), photos: realPhotos() };
}

export function simulatedCamera(deps: Deps): Backend {
  const camera = new SimulatedCamera({
    map: parseFsMap(fsMapFile),
    bankMap: parseBankMap(bankMapFile),
    interfaceVersion: SIMULATED_INTERFACE,
  });
  camera.plug(false);
  const bluetooth = new SimulatedBluetooth(camera, zlib, LATENCY);
  // As after the pairing, when the camera still shows its Bluetooth menu.
  bluetooth.faults.menuOpen = MENU_ASKS;
  const parts = backend(new MemoryFolder(), bluetooth, true, deps);
  return {
    ...parts,
    photos: new SimulatedPhotos(async () => (await parts.remembered()) !== undefined),
    powerCycle: () => {
      bluetooth.powerCycle();
    },
    pressOk: () => {
      camera.receiver?.press(WRITING_MS);
    },
  };
}
