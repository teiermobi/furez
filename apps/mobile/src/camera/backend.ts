import {
  BluetoothService,
  SimulatedBluetooth,
  SimulatedCamera,
  type BackupStore,
  type BluetoothMemory,
  type BluetoothPort,
  type BluetoothStep,
  type Journal,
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

/** Test builds only: `npm run ios:sim`. */
export const CAN_SIMULATE = __DEV__ || process.env.EXPO_PUBLIC_SIMULATED_CAMERA === '1';

/** Milliseconds per step of the simulated camera, so that progress can be seen. */
const LATENCY = 110;
/** So often the simulated camera is asked before its menu is closed. */
const MENU_ASKS = 3;

/** The camera as the app uses it, with what belongs to it. The simulated one keeps nothing and shares nothing. */
export interface Backend {
  available: boolean;
  service: BluetoothService;
  backups: BackupStore;
  journal: Journal;
  trust: BluetoothMemory;
  /** The camera connected last: it is asked directly before anything is searched. */
  remembered: () => string | undefined;
  /** Switches the simulated camera off and on. */
  powerCycle?: () => void;
}

interface Deps {
  clock: Clock;
  ids: IdSource;
  step: (step: BluetoothStep) => void;
  /** For the log a person can copy: lengths and places in the file, never a value. */
  note: (line: string) => void;
}

function backend(
  folder: Folder,
  bluetooth: BluetoothPort,
  available: boolean,
  remembered: () => string | undefined,
  deps: Deps,
): Backend {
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
  return { available, service, backups, journal, trust, remembered };
}

export function realCamera(deps: Deps): Backend {
  const folder = cameraLink ? new DeviceFolder(cameraLink.privateFolder()) : new MemoryFolder();
  return backend(
    folder,
    nativeBluetooth(cameraLink),
    cameraLink !== null,
    () => cameraLink?.remembered() ?? undefined,
    deps,
  );
}

export function simulatedCamera(deps: Deps): Backend {
  const camera = new SimulatedCamera({ map: parseFsMap(fsMapFile), bankMap: parseBankMap(bankMapFile) });
  camera.plug(false);
  const bluetooth = new SimulatedBluetooth(camera, zlib, LATENCY);
  // As after the pairing, when the camera still shows its Bluetooth menu.
  bluetooth.faults.menuOpen = MENU_ASKS;
  return {
    ...backend(new MemoryFolder(), bluetooth, true, () => undefined, deps),
    powerCycle: () => {
      bluetooth.powerCycle();
    },
  };
}
