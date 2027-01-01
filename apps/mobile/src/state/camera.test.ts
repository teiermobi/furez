import { madeUpInterface } from '@frs/domain';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  askVersion,
  lookAtUpdate,
  readSlots,
  search,
  sendUpdate,
  takeCamera,
  tryOut,
  useCamera,
} from './camera';

/*
 * The state behind the pages, with the simulated camera. What only a phone has is replaced; everything else, from the
 * services to the packed settings files, is the app's own.
 */

vi.hoisted(() => {
  vi.stubGlobal('__DEV__', true);
});
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo/fetch', () => ({ fetch: () => Promise.reject(new Error('offline')) }));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock('expo-file-system', () => ({ Paths: { document: { uri: 'file:///documents' } } }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
vi.mock('../storage/device-folder', async () => ({
  DeviceFolder: (await import('../core/folder')).MemoryFolder,
}));
vi.mock('../camera/rehearsal', () => ({ rehearsed: () => undefined }));
vi.mock('../camera/simulated-photos', () => ({
  SimulatedPhotos: class {
    listen = () => () => undefined;
  },
}));
vi.mock('../camera/simulated-arrivals', () => ({
  SimulatedArrivals: class {
    listen = () => () => undefined;
    say = () => undefined;
    state = () => Promise.resolve({ wanted: false, waiting: false, messages: true });
  },
}));

/** Waits without waiting: the simulated camera takes its time. */
async function through(work: Promise<unknown>): Promise<void> {
  let done = false as boolean;
  void work.finally(() => (done = true));
  while (!done) await vi.advanceTimersByTimeAsync(100);
  await work;
}

/** The camera page lies under the other ones and reads the slots as soon as a camera is there (app/(tabs)/camera.tsx). */
function cameraPage(): () => void {
  return useCamera.subscribe(({ overview, slots, work, error }) => {
    const ready = overview?.state.camera && overview.stage === 'confirmed';
    if (ready && !slots && work === undefined && error === undefined) void readSlots();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  return () => vi.useRealTimers();
});

it('asks for the version after off and on, though the page below reads the slots at the same time', async () => {
  await takeCamera(true);
  const offAndOn = async (): Promise<void> => {
    useCamera.getState().powerCycle?.();
    await through(search());
  };
  await through(search());
  await through(tryOut());
  await offAndOn();
  const leave = cameraPage();
  await through(askVersion());
  await through(sendUpdate('1.2.1', madeUpInterface({ version: '1.2.1' })));
  expect(useCamera.getState().update).toMatchObject({ version: '1.2.0', state: 'offered' });
  useCamera.getState().pressOk?.();
  await vi.advanceTimersByTimeAsync(5000);
  await through(lookAtUpdate());
  expect(useCamera.getState().update).toMatchObject({ state: 'written' });
  await offAndOn();
  await through(lookAtUpdate());
  leave();
  expect(useCamera.getState()).toMatchObject({
    error: undefined,
    update: { version: '1.2.1', state: 'none' },
  });
  expect(useCamera.getState().slots).toMatchObject({ fs: { length: 3 }, custom: { length: 7 } });
});
