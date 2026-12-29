import { appendFile, mkdir } from 'node:fs/promises';
import { existsSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, Menu, protocol, session, shell, type IpcMainInvokeEvent } from 'electron';
import { parseBankMap, parseFsMap } from '@frs/domain';
import {
  BluetoothService,
  CameraService,
  LibraryService,
  SimulatedBluetooth,
  SimulatedCamera,
  webCryptoHasher,
  type BluetoothPort,
  type CameraPort,
  type CameraStatus,
  type MediaPort,
} from '@frs/application';
import bankJson from '@frs/domain/maps/bank-map.x-e5.json';
import mapJson from '@frs/domain/maps/fs-map.x-e5.json';
import type { AppInfo, AppSettings, EventName, Events, WriteStep } from '../shared/api';
import { EVENT } from '../shared/channels';
import { BridgeBluetooth, BridgeCamera, BridgeClient, BridgeMedia } from './bridge';
import { zlib } from './compressor';
import { registerIpc, type AppContext } from './ipc';
import { InterfaceCards } from './interface/cards';
import { FolderDisks, MacDisks } from './interface/disks';
import { InterfacePackages } from './interface/packages';
import { InterfaceReleases } from './interface/releases';
import { InterfaceService, type InterfaceMemory } from './interface/service';
import { archiveFetch } from './interface/sim-releases';
import { PhotoReader } from './photos';
import { SecretStore } from './secrets';
import { FolderMedia } from './card-media';
import { AppChooser } from './open-with';
import { CAMERA_SOURCE, ShotSources } from './shot-sources';
import { ShotService, SHOT_SCHEME } from './shots';
import { demoLook, SimulatedMedia } from './sim-media';
import { FileBackupStore, FileBluetoothMemory, FileJournal, FileRecipeStore, JsonSettings } from './stores';
import { initialWindow, MIN_WINDOW, rememberWindow } from './window-state';

const SIMULATOR = process.env.FRS_SIMULATOR === '1';
const SIMULATOR_LATENCY = 90;
const SIMULATOR_CARD_LATENCY = 700;
const DEFAULT_SETTINGS: AppSettings = { allowUnverifiedFirmware: false };
const BACKGROUND = '#000000';

const APP_NAME = 'FUREZ';
/** The app's name before FUREZ; its data folder moves over once. */
const FORMER_NAME = 'Fuji Recipe Studio';
/** What makes a data folder ours; a folder without any of these holds only Chromium's caches. */
const OWN_DATA = ['rezepte', 'backups', 'vorgaenge.json', 'einstellungen.json'];

/**
 * The data folder under the current name, taking over the one under the former name the first time. A folder
 * under the new name that holds none of the app's own data (only caches made at an earlier start) gives way.
 */
function dataFolder(name: string, former: string): string {
  const appData = app.getPath('appData');
  const next = path.join(appData, name);
  const old = path.join(appData, former);
  const ours = (folder: string): boolean => OWN_DATA.some((entry) => existsSync(path.join(folder, entry)));
  if (!ours(old) || ours(next)) return next;
  try {
    if (existsSync(next)) rmSync(next, { recursive: true, force: true });
    renameSync(old, next);
    return next;
  } catch {
    return old;
  }
}

app.setName(APP_NAME);
// Thumbnails and previews of the card's photos come from the cache through furez-shot://; registered before ready.
protocol.registerSchemesAsPrivileged([
  { scheme: SHOT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);
// Simulator data lives apart from real data, so experiments never touch the library or real backups.
app.setPath(
  'userData',
  SIMULATOR
    ? dataFolder(`${APP_NAME} (Simulator)`, `${FORMER_NAME} (Simulator)`)
    : dataFolder(APP_NAME, FORMER_NAME),
);

const userData = app.getPath('userData');
const logFile = path.join(userData, 'protokoll.log');
const windowFile = path.join(userData, 'fenster.json');
const log = (message: string): void => {
  const line = `${new Date().toISOString()} ${message}\n`;
  if (!app.isPackaged) process.stderr.write(line);
  void mkdir(userData, { recursive: true }).then(() => appendFile(logFile, line));
};

let mainWindow: BrowserWindow | undefined;

function send<E extends EventName>(name: E, payload: Events[E]): void {
  mainWindow?.webContents.send(EVENT, name, payload);
}

/**
 * One protokoll.log line per connected camera (and when it changes) on lens detection, to check it on a real body:
 * which lens-name property codes the body advertises and whether a name was found. Never the name or any value.
 */
function lensLog(log: (message: string) => void): (status: CameraStatus | undefined) => void {
  let last: string | undefined;
  return (status) => {
    if (!status) {
      last = undefined;
      return;
    }
    const codes = status.advertisedLensProperties;
    const advertised =
      codes === undefined
        ? 'nicht übermittelt (älteres Kamera-Modul)'
        : codes.length > 0
          ? codes.join(', ')
          : 'keine';
    const line = `Objektiv: gemeldete Eigenschaften ${advertised}; Name erkannt: ${status.lens ? 'ja' : 'nein'}`;
    if (line !== last) log(line);
    last = line;
  };
}

/** The camera port, reporting which step of a write is running while a plan executes, and each status read. */
function observed(
  port: CameraPort,
  step: (step: WriteStep) => void,
  onStatus: (status: CameraStatus | undefined) => void,
): CameraPort {
  return {
    status: async () => {
      const result = await port.status();
      if (result.ok) onStatus(result.value);
      return result;
    },
    readSlots: () => port.readSlots(),
    readSettingsFile: () => {
      step('backup');
      return port.readSettingsFile();
    },
    writeSlot: async (index, writes, name) => {
      step('write');
      const result = await port.writeSlot(index, writes, name);
      step('verify');
      return result;
    },
    restoreSettingsFile: async (file) => {
      step('write');
      const result = await port.restoreSettingsFile(file);
      step('verify');
      return result;
    },
  };
}

function bridgeBinary(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'fuji-bridge');
  const root = path.resolve(app.getAppPath(), '../..');
  const release = path.join(root, 'packages/bridge-swift/.build/release/fuji-bridge');
  return existsSync(release) ? release : path.join(root, 'packages/bridge-swift/.build/debug/fuji-bridge');
}

function exiftoolPath(): string | undefined {
  return app.isPackaged ? path.join(process.resourcesPath, 'exiftool', 'exiftool') : undefined;
}

/** The versions of the camera's interface that come with the app. */
function interfaceFolder(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'oberflaeche')
    : path.join(app.getAppPath(), 'resources/oberflaeche');
}

function createInterface(volumesRoot: string): InterfaceService {
  return new InterfaceService({
    packages: new InterfacePackages(interfaceFolder(), path.join(userData, 'oberflaeche'), log),
    // The simulator's cards are plain folders; a real card is never written there.
    cards: new InterfaceCards(
      volumesRoot,
      SIMULATOR ? new FolderDisks(SIMULATOR_CARD_LATENCY) : new MacDisks(),
    ),
    releases: new InterfaceReleases(SIMULATOR ? archiveFetch(process.env.FRS_SIM_RELEASE) : fetch),
    memory: new JsonSettings<InterfaceMemory>(path.join(userData, 'oberflaeche.json'), {}),
    now: () => new Date(),
    step: (step) => {
      send('interface.step', { step });
    },
    log,
  });
}

async function createContext(): Promise<{ context: AppContext; shutdown: () => Promise<void> }> {
  const fsMap = parseFsMap(mapJson);
  const bankMap = parseBankMap(bankJson);
  const settings = new JsonSettings<AppSettings>(path.join(userData, 'einstellungen.json'), DEFAULT_SETTINGS);
  let current = await settings.get();
  const settingsProxy: AppContext['settings'] = {
    get: () => settings.get(),
    set: async (next: AppSettings) => {
      current = await settings.set(next);
      return current;
    },
  };

  let executingPlan: string | undefined;
  const step = (writeStep: WriteStep): void => {
    if (executingPlan) send('write.step', { planId: executingPlan, step: writeStep });
  };

  let bridge: BridgeClient | undefined;
  let simulator: SimulatedCamera | undefined;
  let port: CameraPort;
  let bluetoothPort: BluetoothPort;
  let media: MediaPort;
  if (SIMULATOR) {
    // FRS_SIM_LENS names a lens for trying the drawing; without it the simulated body names none.
    simulator = new SimulatedCamera({
      map: fsMap,
      bankMap,
      latency: SIMULATOR_LATENCY,
      lens: process.env.FRS_SIM_LENS ?? null,
    });
    port = simulator;
    // FRS_SIM_USB=0: starts with the cable out, as Bluetooth needs it.
    simulator.connected = process.env.FRS_SIM_USB !== '0';
    simulatedBluetooth = new SimulatedBluetooth(simulator, zlib, SIMULATOR_LATENCY);
    bluetoothPort = simulatedBluetooth;
    const attached = simulator;
    const samples = ['street', 'portrait', 'landscape'].map((name) =>
      path.join(app.getAppPath(), 'src/renderer/assets', `sample-${name}.jpg`),
    );
    simulatedMedia = new SimulatedMedia(samples, () => attached.connected);
    media = simulatedMedia;
  } else {
    bridge = new BridgeClient(bridgeBinary(), log);
    bridge.on('attached', (name) => {
      send('camera.changed', { attached: true, ...(name ? { name } : {}) });
    });
    bridge.on('detached', (name) => {
      send('camera.changed', { attached: false, ...(name ? { name } : {}) });
    });
    bridge.on('state', (state) => {
      send('bridge.state', { state });
    });
    bridge.start();
    port = new BridgeCamera(bridge);
    bluetoothPort = new BridgeBluetooth(bridge);
    media = new BridgeMedia(bridge);
  }

  const clock = { now: () => new Date() };
  const ids = { uuid: () => crypto.randomUUID() };
  const library = new LibraryService({
    store: new FileRecipeStore(path.join(userData, 'rezepte'), log),
    clock,
    ids,
  });
  await library.seedIfEmpty();
  const backups = new FileBackupStore(path.join(userData, 'backups'));
  const camera = new CameraService({
    camera: observed(port, step, lensLog(log)),
    backups,
    journal: new FileJournal(path.join(userData, 'vorgaenge.json')),
    clock,
    ids,
    hasher: webCryptoHasher,
    fsMap,
    options: () => current,
  });
  const bluetooth = new BluetoothService({
    bluetooth: bluetoothPort,
    compressor: zlib,
    backups,
    journal: new FileJournal(path.join(userData, 'vorgaenge-bluetooth.json')),
    trust: new FileBluetoothMemory(path.join(userData, 'bluetooth.json')),
    clock,
    ids,
    fsMap,
    bankMap,
    step: (next) => {
      if (executingPlan) step(next);
      else send('bluetooth.step', { step: next });
    },
  });
  const photos = new PhotoReader(exiftoolPath());
  const shotCache = path.join(userData, 'cache', 'aufnahmen');
  const apps = new AppChooser(path.join(shotCache, 'probe'), log);
  const shotFolder = (id: string, card: MediaPort): ShotService =>
    new ShotService({
      source: id,
      media: card,
      photos,
      apps,
      cacheDir: shotCache,
      copyRoot: SIMULATOR ? path.join(userData, 'Aufnahmen') : path.join(app.getPath('pictures'), APP_NAME),
      send,
      log,
      // The simulated camera's samples stand for recipes; a card shows what its photos really carry.
      ...(SIMULATOR && id === CAMERA_SOURCE ? { demo: demoLook, recipes: () => library.list() } : {}),
    });
  // FRS_SIM_VOLUMES: a folder standing in for /Volumes, so cards can be tried without inserting one.
  const volumesRoot = (SIMULATOR ? process.env.FRS_SIM_VOLUMES : undefined) ?? '/Volumes';
  const shots = new ShotSources({
    camera: shotFolder(CAMERA_SOURCE, media),
    apps,
    volumesRoot,
    forCard: (id, volume) => shotFolder(id, new FolderMedia(volume.root)),
    send,
    log,
  });
  await shots.start();
  const context: AppContext = {
    version: app.getVersion(),
    simulator,
    bridgeState: (): AppInfo['bridge'] => (simulator ? 'simulator' : (bridge?.state ?? 'missing')),
    camera,
    bluetooth,
    library,
    photos,
    shots,
    // Without a stand-in folder the simulator has no card at all, so it can never write on a real one.
    interface: createInterface(SIMULATOR ? (process.env.FRS_SIM_VOLUMES ?? '') : volumesRoot),
    secrets: new SecretStore(path.join(userData, 'claude-schluessel.bin')),
    settings: settingsProxy,
    window: () => mainWindow,
    send,
    executing: (planId) => {
      executingPlan = planId;
    },
    log,
  };
  return {
    context,
    shutdown: async () => {
      shots.stop();
      bridge?.stop();
      await photos.close();
    },
  };
}

function rendererUrl(): string | undefined {
  return MAIN_WINDOW_VITE_DEV_SERVER_URL || undefined;
}

/** Only our own page may call into main. */
function trusted(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? '';
  const dev = rendererUrl();
  return dev ? url.startsWith(dev) : url.startsWith('file://');
}

function contentSecurityPolicy(): string {
  const dev = rendererUrl();
  const script = dev ? "'self' 'unsafe-inline'" : "'self'";
  const connect = dev ? `'self' ${dev.replace(/^http/, 'ws')} ${dev}` : "'self'";
  return [
    "default-src 'none'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${SHOT_SCHEME}:`,
    "font-src 'self' data:",
    `connect-src ${connect}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function createWindow(): BrowserWindow {
  const { bounds, maximized } = initialWindow(windowFile);
  const window = new BrowserWindow({
    ...bounds,
    ...MIN_WINDOW,
    show: false,
    backgroundColor: BACKGROUND,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 21 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  if (maximized) window.maximize();
  rememberWindow(window, windowFile);
  window.once('ready-to-show', () => {
    // FRS_QUIET: test runs leave the window in front alone.
    if (SIMULATOR && process.env.FRS_QUIET === '1') window.showInactive();
    else window.show();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  const dev = rendererUrl();
  if (dev) void window.loadURL(dev);
  else void window.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  return window;
}

/** The simulator's card, for the Simulator menu. */
let simulatedMedia: SimulatedMedia | undefined;
/** The simulated camera's Bluetooth side, for the Simulator menu. */
let simulatedBluetooth: SimulatedBluetooth | undefined;

function simulatorMenu(simulator: SimulatedCamera): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    {
      label: 'Simulator',
      submenu: [
        {
          label: 'Kamera anschließen',
          click: () => {
            simulator.plug(true);
            send('camera.changed', { attached: true, name: 'X-E5' });
          },
        },
        {
          label: 'Kamera trennen',
          click: () => {
            simulator.plug(false);
            send('camera.changed', { attached: false, name: 'X-E5' });
          },
        },
        {
          label: 'USB-Modus Kartenleser',
          type: 'checkbox',
          click: (item) => {
            simulator.cardReader = item.checked;
            send('camera.changed', { attached: true, name: 'X-E5' });
          },
        },
        {
          label: 'Leere Karte',
          type: 'checkbox',
          click: (item) => {
            if (simulatedMedia) simulatedMedia.empty = item.checked;
            send('camera.changed', { attached: true, name: 'X-E5' });
          },
        },
        { type: 'separator' },
        {
          label: 'Bluetooth: Kamera aus und wieder ein',
          click: () => {
            simulatedBluetooth?.powerCycle();
          },
        },
        {
          label: 'Bluetooth: Koppeln ablehnen',
          click: () => {
            if (simulatedBluetooth) simulatedBluetooth.faults.refusePairing = true;
          },
        },
        {
          label: 'Bluetooth: nächste Übertragung verfälschen',
          click: () => {
            if (simulatedBluetooth) simulatedBluetooth.faults.corruptRestores = 1;
          },
        },
        {
          label: 'Bluetooth: nächste Übertragung abreißen',
          click: () => {
            if (simulatedBluetooth) simulatedBluetooth.faults.cutRestore = true;
          },
        },
        {
          label: 'Bluetooth: Kamera nach der nächsten Übertragung aus',
          click: () => {
            if (simulatedBluetooth) simulatedBluetooth.faults.offAfterRestore = true;
          },
        },
        { type: 'separator' },
        {
          label: 'Beim nächsten Schreiben Kabel ziehen',
          click: () => {
            simulator.faults.disconnectAfterWrites = 3;
          },
        },
        {
          label: 'Nächsten Wert ablehnen (Schärfe)',
          click: () => {
            simulator.faults.refuseCode = '0xD1A0';
          },
        },
        {
          label: 'Rücklesen verfälschen',
          type: 'checkbox',
          click: (item) => {
            simulator.faults.corruptRestore = item.checked;
          },
        },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();

app.on('second-instance', () => {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.focus();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
});

void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [contentSecurityPolicy()] },
    });
  });

  // While developing, the app runs as Electron; give the Dock its real icon.
  if (!app.isPackaged) app.dock?.setIcon(path.join(app.getAppPath(), 'resources/icon.png'));

  const { context, shutdown } = await createContext();
  protocol.handle(SHOT_SCHEME, (request) => context.shots.serve(request.url));
  registerIpc(context, trusted);
  if (context.simulator) simulatorMenu(context.simulator);
  mainWindow = createWindow();
  // Should a card's arrival in /Volumes slip past the watcher, coming back to the window finds it.
  app.on('browser-window-focus', () => {
    void context.shots.rescan();
  });
  mainWindow.on('closed', () => {
    mainWindow = undefined;
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
  app.on('before-quit', () => {
    void shutdown();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
