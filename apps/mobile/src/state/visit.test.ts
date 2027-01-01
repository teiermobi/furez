import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Rehearsed } from '../camera/rehearsal';
import { cameraErrand } from '../core/flow';
import { useArrivals } from './arrivals';
import { disconnect, giveUpErrand, goOnErrand, guide, seek, takeCamera, tryOut, useCamera } from './camera';
import { prefer, useApp } from './library';
import { seen, useLink, wantBack } from './link';
import { usePhotos } from './photos';
import { goneTo } from './place';
import { againPhotos, endPhotos, followVisits, useVisit, visitSeen } from './visit';

/*
 * The whole way to the camera as somebody goes it: which page they are at, and nothing else. Camera and photos are the
 * simulated ones, everything between them and the pages is the app's own.
 */

const rehearsal = vi.hoisted(() => {
  vi.stubGlobal('__DEV__', true);
  // The sample pictures are a matter of the bundler.
  const { _extensions: kinds } = process.getBuiltinModule('node:module') as unknown as {
    _extensions: Record<string, (module: { exports: unknown }) => void>;
  };
  kinds['.jpg'] = (module) => (module.exports = 1);
  const app = new Set<(state: string) => void>();
  const play: { state: string | undefined; refusal: string; breakdown: string; arrives: boolean } = {
    state: undefined,
    refusal: '',
    breakdown: '',
    arrives: false,
  };
  return { ...play, app };
});
vi.mock('../camera/rehearsal', () => ({
  rehearsed: () => rehearsal.state,
  refusal: () => rehearsal.refusal,
  breakdown: () => rehearsal.breakdown,
  isArriving: () => rehearsal.arrives,
  shootsAlone: () => false,
  arrivalRefusal: () => '',
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: (state: string) => void) => rehearsal.app.add(listener),
  },
  Image: { resolveAssetSource: () => ({ uri: 'sample.jpg' }) },
}));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo/fetch', () => ({ fetch: () => Promise.reject(new Error('offline')) }));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock('expo-file-system', () => ({
  Paths: {
    document: { uri: 'file:///documents' },
    cache: { uri: 'file:///cache' },
    availableDiskSpace: 1e12,
  },
  Directory: class {
    create = () => undefined;
  },
  File: class {
    uri = 'file:///copy';
    exists = true;
    copy = () => Promise.resolve();
  },
}));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
vi.mock('../storage/device-folder', async () => ({
  DeviceFolder: (await import('../core/folder')).MemoryFolder,
}));

const { setImmediate: soon } = globalThis;
const STEP_MS = 50;

/** Sums, such as that of a backup, are worked out beside the clock of the tests. */
const sums = new Set<Promise<unknown>>();
const digest = crypto.subtle.digest.bind(crypto.subtle);
vi.spyOn(crypto.subtle, 'digest').mockImplementation((algorithm, data) => {
  const sum = digest(algorithm, data).finally(() => sums.delete(sum));
  sums.add(sum);
  return sum;
});

/** Time goes by in small steps, and stands still while a sum is worked out: a slow computer takes longer than a step for it. */
async function moment(ms: number): Promise<void> {
  for (let gone = 0; gone < ms; gone += STEP_MS) {
    await vi.advanceTimersByTimeAsync(STEP_MS);
    do {
      await Promise.allSettled(sums);
      await new Promise<void>((resolve) => void soon(resolve));
    } while (sums.size > 0);
  }
}
const stage = () => usePhotos.getState().stage;
const names = (): string[] =>
  usePhotos.getState().shots.flatMap(({ files }) => files.map(({ name }) => name));
const camera = () => useCamera.getState();
const isConnected = (): boolean => camera().overview?.state.camera != null;

/** Every stage the way goes through from now on. */
function stages(): string[] {
  const all: string[] = [];
  usePhotos.subscribe((now, before) => {
    if (now.stage !== before.stage) all.push(now.stage);
  });
  return all;
}

/** What the page of the camera does as long as somebody is there (app/(tabs)/camera.tsx). */
function cameraPage(): () => void {
  const look = (): void => {
    const { overview, interrupted, work, error, slots } = camera();
    const errand = cameraErrand({
      overview,
      interrupted: interrupted !== undefined,
      work,
      failed: error !== undefined,
      read: slots !== undefined,
    });
    if (errand) void goOnErrand(errand);
  };
  const end = useCamera.subscribe(look);
  look();
  return end;
}

/** Somebody opens the app. */
async function open(state: Rehearsed | undefined): Promise<void> {
  rehearsal.state = state;
  await prefer({ paired: state !== undefined });
  const taken = takeCamera(true);
  await moment(100);
  await taken;
  seen(true);
}

let stop = (): void => undefined;
beforeEach(() => {
  vi.useFakeTimers();
  rehearsal.refusal = '';
  rehearsal.breakdown = '';
  rehearsal.arrives = false;
  goneTo('/');
  stop = followVisits();
  return async () => {
    endPhotos();
    await moment(1000);
    goneTo('/');
    stop();
    seen(false);
    vi.useRealTimers();
  };
});

describe('a camera this phone knows', () => {
  it('is connected before anybody has tapped anything, and is asked nothing', async () => {
    await open('known');
    await moment(3000);
    expect(isConnected()).toBe(true);
    expect(useLink.getState().phase).toBe('here');
    expect(camera()).toMatchObject({ slots: undefined, work: undefined, error: undefined });
  });

  it('shows its places to whoever comes to its page', async () => {
    await open('known');
    await moment(3000);
    const leave = cameraPage();
    await moment(5000);
    leave();
    expect(camera().overview?.stage).toBe('confirmed');
    expect(camera().slots?.fs).toHaveLength(3);
  });

  it('goes when it is sent away, without a word about it, and comes back when it is wanted', async () => {
    await open('known');
    await moment(3000);
    const leave = cameraPage();
    await moment(5000);
    void disconnect();
    await moment(10_000);
    expect(isConnected()).toBe(false);
    expect(camera()).toMatchObject({ error: undefined, work: undefined, slots: undefined });
    wantBack();
    await moment(10_000);
    leave();
    expect(camera().slots?.fs).toHaveLength(3);
  });

  it('is waited for when it is off, and connects as soon as it is on', async () => {
    await open('off');
    await moment(3000);
    expect(useLink.getState().phase).toBe('silent');
    await moment(60_000);
    camera().switchOn?.();
    await moment(1000);
    expect(isConnected()).toBe(true);
    expect(camera().error).toBeUndefined();
  });

  it('is not asked any longer for its places when somebody goes elsewhere while it has a menu open', async () => {
    await open('inMenu');
    await moment(3000);
    const leave = cameraPage();
    await moment(6000);
    expect(camera()).toMatchObject({ waiting: true, byItself: true, work: 'connect' });
    leave();
    void giveUpErrand();
    await moment(5000);
    expect(camera()).toMatchObject({ waiting: false, byItself: false, work: undefined, error: undefined });
    expect(isConnected()).toBe(true);
    // Back again, and the menu is closed in the meantime.
    const again = cameraPage();
    await moment(25_000);
    again();
    expect(camera().slots?.fs).toHaveLength(3);
  });

  it('says it when it does not know the phone any more, and tries again when somebody says so', async () => {
    await open('forgotten');
    await moment(8000);
    expect(useLink.getState()).toMatchObject({ phase: 'refused', problem: { kind: 'PAIRING_FAILED' } });
    wantBack();
    await moment(3000);
    expect(isConnected()).toBe(true);
  });

  it('says it when Bluetooth is off', async () => {
    await open('noBluetooth');
    await moment(3000);
    expect(useLink.getState().phase).toBe('bluetoothOff');
  });
});

it('opens the photos as soon as Bluetooth is on, when only that was missing', async () => {
  await open('noBluetooth');
  await moment(3000);
  goneTo('/photos');
  await moment(5000);
  expect(usePhotos.getState()).toMatchObject({ stage: 'closed', problem: 'BLUETOOTH_OFF' });
  camera().switchOn?.();
  await moment(15_000);
  expect(usePhotos.getState()).toMatchObject({ stage: 'open', problem: undefined });
});

describe('the photos on it', () => {
  it('come because somebody goes to their page, with no other tap', async () => {
    await open('known');
    await moment(3000);
    const way = stages();
    goneTo('/photos');
    await moment(9000);
    expect(way).toEqual(['bluetooth', 'network', 'permit', 'camera', 'confirm', 'open']);
    expect(usePhotos.getState().shots.length).toBeGreaterThan(0);
  });

  it('wait for a camera that is off, and come as soon as it is on', async () => {
    await open('off');
    await moment(3000);
    const way = stages();
    goneTo('/photos');
    await moment(30_000);
    // It was known to be off, so nobody has to wait until that is found out again.
    expect(way).toEqual(['bluetooth', 'away']);
    camera().switchOn?.();
    await moment(9000);
    expect(stage()).toBe('open');
    expect(usePhotos.getState().problem).toBeUndefined();
  });

  it('stay for a while when somebody looks at a recipe, and are there again at once later on', async () => {
    await open('known');
    goneTo('/photos');
    await moment(12_000);
    goneTo('/');
    goneTo('/recipe/1');
    await moment(15_000);
    expect(stage()).toBe('open');
    goneTo('/photos');
    await moment(30_000);
    expect(stage()).toBe('open');
    goneTo('/settings');
    await moment(80_000);
    expect(stage()).toBe('open');
    await moment(15_000);
    expect(stage()).toBe('resting');
    const before = names();
    expect(before.length).toBeGreaterThan(10);
    goneTo('/photos');
    await moment(100);
    // What was read stays in sight while the camera is called.
    expect(names()).toEqual(before);
    expect(usePhotos.getState()).toMatchObject({ stage: 'again', awaited: 0 });
    await moment(8000);
    expect(stage()).toBe('open');
  });

  it('make way at once for the page of the camera, which is connected there again by itself', async () => {
    await open('known');
    goneTo('/photos');
    await moment(12_000);
    goneTo('/camera');
    const leave = cameraPage();
    await moment(100);
    expect(stage()).toBe('resting');
    await moment(8000);
    leave();
    expect(camera().slots?.fs).toHaveLength(3);
    expect(stage()).toBe('resting');
    goneTo('/photos');
    await moment(8000);
    expect(stage()).toBe('open');
  });

  it('say once what is in the way, and open with one tap after that', async () => {
    rehearsal.refusal = 'busy';
    await open('known');
    goneTo('/photos');
    await moment(20_000);
    expect(usePhotos.getState()).toMatchObject({ stage: 'closed', problem: 'CAMERA_BUSY' });
    expect(useVisit.getState().wished).toBe(false);
    againPhotos();
    await moment(12_000);
    expect(usePhotos.getState()).toMatchObject({ stage: 'open', problem: undefined });
  });

  it('do not open again after somebody has closed them, and do when they come back', async () => {
    await open('known');
    goneTo('/photos');
    await moment(12_000);
    endPhotos();
    await moment(30_000);
    expect(stage()).toBe('closed');
    goneTo('/');
    goneTo('/photos');
    await moment(12_000);
    expect(stage()).toBe('open');
  });

  it('open again by themselves when the app was left on the way', async () => {
    await open('known');
    await moment(3000);
    goneTo('/photos');
    await moment(1500);
    const way = stages();
    visitSeen(false);
    for (const app of rehearsal.app) app('background');
    // Everything stands still there.
    vi.setSystemTime(Date.now() + 60_000);
    for (const app of rehearsal.app) app('active');
    visitSeen(true);
    await moment(12_000);
    expect(way.filter((step) => step === 'bluetooth')).toHaveLength(2);
    expect(usePhotos.getState()).toMatchObject({ stage: 'open', problem: undefined });
  });

  it('keep their place when the camera goes off in between, and come back by themselves once it is on', async () => {
    rehearsal.breakdown = 'gone';
    await open('known');
    goneTo('/photos');
    await moment(12_000);
    const way = stages();
    await moment(14_000);
    const { shots } = usePhotos.getState();
    expect(shots.length).toBeGreaterThan(10);
    await moment(30_000);
    // Every stage once, however many heard of it.
    expect(way.filter((step, at) => step !== way[at - 1])).toEqual(['again', 'away', 'again', 'open']);
    // Nobody waited for a picture: nothing had to be said about it.
    expect(usePhotos.getState()).toMatchObject({ problem: undefined, awaited: 0 });
    expect(usePhotos.getState().shots.length).toBeGreaterThanOrEqual(shots.length);
  });
});

it('leads from the first connection through the trial with two taps, and compares by itself', async () => {
  await open(undefined);
  await moment(3000);
  expect(camera().overview).toBeUndefined();
  goneTo('/camera');
  const leave = cameraPage();
  guide(2, 'photos');
  void seek(() => true);
  await moment(12_000);
  expect(camera()).toMatchObject({ guide: 0, onwards: 'photos', overview: { stage: 'none' } });
  expect(useApp.getState().preferences.paired).toBe(true);
  void tryOut();
  await moment(15_000);
  expect(camera().overview).toMatchObject({ stage: 'returned', reconnected: false });
  camera().powerCycle?.();
  await moment(25_000);
  leave();
  expect(camera()).toMatchObject({ trialPassed: true, trialReturned: false, error: undefined });
  expect(camera().slots?.fs).toHaveLength(3);
});

describe('a new photo', () => {
  const arrivals = () => useArrivals.getState();

  it('comes by itself, and the photos on the card open after it', async () => {
    rehearsal.arrives = true;
    await open('known');
    await moment(3000);
    arrivals().shoot?.();
    arrivals().shoot?.();
    await moment(600);
    expect([arrivals().stage, stage()]).toEqual(['network', 'closed']);
    await moment(5600);
    expect(arrivals()).toMatchObject({ stage: 'pictures', at: 1, count: 2 });
    // Somebody wants the camera now: they get it after the first one.
    goneTo('/photos');
    await moment(3200);
    expect(arrivals()).toMatchObject({ stage: 'closed', round: 1, waiting: true });
    expect(stage()).not.toBe('closed');
    await moment(12_000);
    expect([stage(), arrivals().round]).toEqual(['open', 1]);
    endPhotos();
    await moment(12_000);
    expect(arrivals()).toMatchObject({ stage: 'closed', round: 1, waiting: false });
    expect(arrivals().came).toHaveLength(2);
  });

  /** At the photos on the card, and then in another app for a while. */
  async function leaveAtTheCard(shots: number): Promise<void> {
    rehearsal.arrives = true;
    await open('known');
    goneTo('/photos');
    await moment(12_000);
    expect(stage()).toBe('open');
    visitSeen(false);
    seen(false);
    for (const app of rehearsal.app) app('background');
    vi.setSystemTime(Date.now() + 60_000);
    for (let shot = 0; shot < shots; shot += 1) arrivals().shoot?.();
    await moment(500);
  }
  async function comeBack(): Promise<void> {
    for (const app of rehearsal.app) app('active');
    seen(true);
    visitSeen(true);
    await moment(1000);
  }

  it('comes first when somebody opens the app because of it, and the photos on the card after it', async () => {
    await leaveAtTheCard(1);
    const before = names();
    const way = stages();
    await comeBack();
    await moment(1500);
    expect([arrivals().stage, stage()]).toEqual(['network', 'resting']);
    for (let waited = 0; arrivals().round === 0 && waited < 30_000; waited += 500) await moment(500);
    expect(way).toEqual(['resting']);
    await moment(12_000);
    expect(stage()).toBe('open');
    expect(names().slice(0, before.length)).toEqual(before);
    expect(arrivals()).toMatchObject({ round: 1, waiting: false });
  });

  it('comes also to somebody who is looking at the photos on the card', async () => {
    rehearsal.arrives = true;
    await open('known');
    goneTo('/photos');
    await moment(12_000);
    const before = names();
    arrivals().shoot?.();
    await moment(12_000);
    expect(arrivals().round).toBe(1);
    expect(names().slice(0, before.length)).toEqual(before);
    await moment(12_000);
    expect([stage(), usePhotos.getState().problem]).toEqual(['open', undefined]);
  });

  it('does not keep anybody from the card again and again when it is one of many', async () => {
    await leaveAtTheCard(8);
    await comeBack();
    for (let waited = 0; arrivals().round === 0 && waited < 30_000; waited += 500) await moment(500);
    await moment(12_000);
    expect([stage(), arrivals().round]).toEqual(['open', 1]);
    // The others come as soon as the card is out of sight.
    endPhotos();
    await moment(45_000);
    expect(arrivals()).toMatchObject({ stage: 'closed', waiting: false });
    expect(arrivals().came).toHaveLength(8);
  }, 20_000);

  it('waits for the places of the camera, which somebody looks at', async () => {
    rehearsal.arrives = true;
    await open('known');
    await moment(3000);
    goneTo('/camera');
    const leave = cameraPage();
    await moment(100);
    expect(camera().work).toBeDefined();
    const known: (number | undefined)[] = [];
    const end = useArrivals.subscribe((now, before) => {
      if (now.stage === 'network' && before.stage === 'closed') known.push(camera().slots?.fs.length);
    });
    arrivals().shoot?.();
    for (let waited = 0; arrivals().round === 0 && waited < 60_000; waited += 1000) await moment(1000);
    expect(known).toEqual([3]);
    end();
    leave();
  });
});
