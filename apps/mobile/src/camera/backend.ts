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
import { realArrivals, type ArrivalSource } from './arrival-source';
import { nativeBluetooth } from './native-bluetooth';
import { realPhotos, type PhotoSource } from './photo-source';
import { rehearsed } from './rehearsal';
import { SimulatedArrivals } from './simulated-arrivals';
import { SimulatedPhotos } from './simulated-photos';

/** Test builds only: `npm run ios:sim`. */
export const CAN_SIMULATE = __DEV__ || process.env.EXPO_PUBLIC_SIMULATED_CAMERA === '1';

/** Milliseconds per step of the simulated camera, so that progress can be seen. */
const LATENCY = 110;
/** The FUREZ on it: it takes the next one without a card. */
const SIMULATED_INTERFACE = '1.2.0';
/** So long it writes into its memory. */
const WRITING_MS = 4000;
/** So long after the start somebody switches it on, when that is to be seen. */
const LATE_MS = 9000;
/** So often the simulated camera is asked before its menu is closed. */
const MENU_ASKS = 3;
const LONG_MENU_ASKS = 10;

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
  /** New photos that come by themselves. */
  arrivals: ArrivalSource | undefined;
  /** What somebody has said to iOS about Bluetooth. Looking asks nobody. */
  permission: () => 'unasked' | 'allowed' | 'denied';
  /** True once the app has been in the background for so many seconds, false as soon as it is in front again. */
  away: (seconds: number) => Promise<boolean>;
  sentAway?: (away: boolean) => void;
  /** Switches the simulated camera off and on. */
  powerCycle?: () => void;
  /** Switches it on, when it was off from the start. */
  switchOn?: () => void;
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
): Omit<Backend, 'photos' | 'arrivals' | 'permission' | 'away'> {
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
  return {
    ...backend(folder, nativeBluetooth(cameraLink), cameraLink !== null, deps),
    photos: realPhotos(),
    arrivals: realArrivals(),
    permission: () => cameraLink?.permission() ?? 'denied',
    away: (seconds) => cameraLink?.away(seconds) ?? Promise.resolve(false),
    sentAway: (away) => cameraLink?.sentAway(away),
  };
}

export async function simulatedCamera(deps: Deps): Promise<Backend> {
  const camera = new SimulatedCamera({
    map: parseFsMap(fsMapFile),
    bankMap: parseBankMap(bankMapFile),
    interfaceVersion: SIMULATED_INTERFACE,
  });
  camera.plug(false);
  const bluetooth = new SimulatedBluetooth(camera, zlib, LATENCY);
  const folder = new MemoryFolder();
  const state = rehearsed();
  if (state === undefined) {
    // As after the pairing, when the camera still shows its Bluetooth menu.
    bluetooth.faults.menuOpen = MENU_ASKS;
  } else {
    await passTrial(camera, folder, deps);
    bluetooth.know();
    if (state === 'inMenu') bluetooth.faults.menuOpen = LONG_MENU_ASKS;
    if (state === 'off' || state === 'late') bluetooth.switchOff();
    if (state === 'late')
      setTimeout(() => {
        bluetooth.switchOn();
      }, LATE_MS);
    if (state === 'noBluetooth') bluetooth.faults.power = 'off';
    // Once alone is not believed.
    if (state === 'forgotten') bluetooth.faults.refusePairing = 2;
  }
  return {
    ...backend(folder, bluetooth, true, deps),
    photos: new SimulatedPhotos(bluetooth),
    arrivals: new SimulatedArrivals(bluetooth),
    permission: () => 'allowed',
    away: () => Promise.resolve(false),
    powerCycle: () => {
      bluetooth.powerCycle();
    },
    switchOn: () => {
      delete bluetooth.faults.power;
      bluetooth.switchOn();
    },
    pressOk: () => {
      camera.receiver?.press(WRITING_MS);
    },
  };
}

/** What happened on an earlier day: paired, tried, switched off and on, compared. */
async function passTrial(camera: SimulatedCamera, folder: Folder, deps: Deps): Promise<void> {
  const quick = new SimulatedBluetooth(camera, zlib);
  const silent = { ...deps, step: () => undefined, progress: () => undefined, note: () => undefined };
  const { service } = backend(folder, quick, true, silent);
  const [found] = await service.scan().then((all) => (all.ok ? all.value : []));
  if (!found) return;
  await service.connect(found.id);
  await service.tryOut();
  quick.powerCycle();
  await service.connect(found.id);
  await service.confirmTrial();
}
