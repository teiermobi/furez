import { beforeEach, expect, it, vi } from 'vitest';
import { lookAtUpdate, search, takeCamera, tryOut, useCamera } from './camera';
import { news, useNews } from './news';
import { bringNewest, bringNothing, lookForRelease, useUpdate } from './update';

/*
 * From the mark that there is a new version to the version on the camera, with the simulated camera and the simulated
 * releases. What only a phone has is replaced.
 */

vi.hoisted(() => {
  vi.stubGlobal('__DEV__', true);
  vi.stubEnv('EXPO_PUBLIC_SIMULATED_COLLECTION', '1');
});
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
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

vi.mock('expo/fetch', () => ({ fetch: () => Promise.reject(new Error('offline')) }));

/** Waits without waiting: the simulated camera takes its time. */
async function through(work: Promise<unknown>): Promise<void> {
  let done = false as boolean;
  void work.finally(() => (done = true));
  while (!done) await vi.advanceTimersByTimeAsync(100);
  await work;
}

beforeEach(() => {
  vi.useFakeTimers();
  return () => vi.useRealTimers();
});

it('brings what is new to the camera with one tap, and then there is nothing new any more', async () => {
  await takeCamera(true);
  // Whoever has just got the app is told nothing.
  await through(lookForRelease());
  await vi.advanceTimersByTimeAsync(10);
  expect(useNews.getState()).toMatchObject({ version: null, newest: '1.2.0' });
  await through(lookForRelease());
  await vi.advanceTimersByTimeAsync(10);
  expect(useNews.getState()).toMatchObject({ version: '1.2.1', fresh: true });
  expect(useNews.getState().changes[0]?.changes).not.toHaveLength(0);

  await through(search());
  await through(tryOut());
  useCamera.getState().powerCycle?.();
  // Not connected: the one tap looks for the camera as well.
  await through(bringNewest());
  expect(useUpdate.getState()).toMatchObject({ bringing: false, busy: undefined, problem: undefined });
  expect(useCamera.getState()).toMatchObject({
    error: undefined,
    share: undefined,
    sent: { version: '1.2.1' },
    update: { version: '1.2.0', state: 'offered' },
  });
  await vi.advanceTimersByTimeAsync(10);
  expect(useNews.getState()).toMatchObject({ version: '1.2.1', installed: '1.2.0' });

  useCamera.getState().pressOk?.();
  await vi.advanceTimersByTimeAsync(5000);
  useCamera.getState().powerCycle?.();
  await through(search());
  await through(lookAtUpdate());
  await vi.advanceTimersByTimeAsync(10);
  expect(useNews.getState()).toMatchObject({ version: null, fresh: false, installed: '1.2.1' });
  // Once more: the camera has it already, and nothing is sent.
  await through(bringNewest());
  expect(useCamera.getState().update).toMatchObject({ version: '1.2.1', state: 'none' });
});

it('sends nothing when somebody leaves while the camera is being looked for', async () => {
  await takeCamera(true);
  await news.onCamera('1.2.0');
  const bringing = bringNewest();
  bringNothing();
  await through(bringing);
  expect(useCamera.getState().update).toBeUndefined();
  expect(useUpdate.getState().bringing).toBe(false);
});
