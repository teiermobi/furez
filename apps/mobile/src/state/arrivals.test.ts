import { err, ok, type Result } from '@frs/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArrivalNews, ArrivalProblem } from '../camera/arrival-source';
import { SHOWN_MS } from '../core/arrival';
import { againArrivals, takeArrivals, useArrivals, wantArrivals } from './arrivals';
import { hush, useApp } from './library';
import { makeRoom, occupy, useLink } from './link';

vi.mock('react-native', () => ({}));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
vi.mock('expo-file-system', () => ({ Paths: { document: { uri: 'file:///documents' } } }));
vi.mock('../storage/device-folder', async () => {
  const { MemoryFolder } = await import('../core/folder');
  return { DeviceFolder: MemoryFolder };
});

/** The camera and iOS in a few variables. */
async function setup({ wanted = true } = {}) {
  const now = {
    wanted,
    waiting: 0,
    allowed: true,
    free: true,
    fetches: 0,
    enough: 0,
    said: [] as string[],
    news: undefined as ArrivalNews | undefined,
    end: (() => undefined) as (answer: Result<number, ArrivalProblem>) => void,
    /** One picture is there. */
    hand: () => {
      now.waiting -= 1;
      now.news?.arrived('small.jpg', true);
    },
  };
  await takeArrivals(
    {
      state: () => Promise.resolve({ wanted: now.wanted, waiting: now.waiting > 0, messages: true }),
      allow: () =>
        Promise.resolve(now.allowed ? ok(true as const) : err({ kind: 'PHOTOS_DENIED', message: '' })),
      want: (on) => {
        now.wanted = on;
        return Promise.resolve();
      },
      say: (title) => now.said.push(title),
      fetch: () => {
        now.fetches += 1;
        return new Promise((resolve) => (now.end = resolve));
      },
      enough: () => {
        now.enough += 1;
        return Promise.resolve();
      },
      listen: (news) => {
        now.news = news;
        return () => (now.news = undefined);
      },
    },
    () => now.free,
  );
  endLast = () => {
    now.end(ok(0));
  };
  return now;
}
let endLast: (() => void) | undefined;
const moment = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const seen = () => useArrivals.getState();
const told = () => useApp.getState().notice?.text;

beforeEach(() => {
  vi.useFakeTimers();
  useLink.setState({ phase: 'here', front: true });
  hush();
  return async () => {
    endLast?.();
    await moment();
    await takeArrivals(undefined, () => false);
    vi.useRealTimers();
  };
});

describe('a new photo', () => {
  it('comes as soon as the camera reports it', async () => {
    const now = await setup();
    await moment(5000);
    expect(now.fetches).toBe(0);
    now.waiting = 2;
    now.news?.report(true);
    expect([now.fetches, seen().stage]).toEqual([1, 'network']);
    now.news?.stage('pictures');
    now.news?.progress(1, 2, 0.5);
    expect([seen().stage, seen().at, seen().count]).toEqual(['pictures', 1, 2]);
    now.hand();
    now.hand();
    now.end(ok(2));
    // iOS hands this over after the answer.
    await moment();
    now.news?.stage('pictures');
    expect([seen().stage, seen().round, seen().shown, seen().waiting]).toEqual(['closed', 2, true, false]);
    expect(seen().came.map(({ picture }) => picture)).toEqual(['small.jpg', 'small.jpg']);
    expect(seen().brought).toEqual({ count: 2 });
    await moment(SHOWN_MS);
    expect([seen().shown, now.fetches]).toEqual([false, 1]);
  });

  it('waits until nothing else is going on with the camera', async () => {
    const now = await setup();
    now.waiting = 1;
    now.free = false;
    now.news?.report(true);
    await moment(3000);
    expect(now.fetches).toBe(0);
    now.free = true;
    const over = occupy();
    await moment(3000);
    expect(now.fetches).toBe(0);
    over();
    useLink.setState({ phase: 'silent' });
    await moment(3000);
    expect(now.fetches).toBe(0);
    useLink.setState({ phase: 'here' });
    await moment(500);
    expect(now.fetches).toBe(1);
  });

  it('makes way after the one that is on its way, and the others come later', async () => {
    const now = await setup();
    now.waiting = 2;
    now.news?.report(true);
    now.hand();
    let room = false;
    void makeRoom().then(() => (room = true));
    await moment();
    expect([now.enough, room]).toEqual([1, false]);
    now.end(ok(1));
    await moment();
    expect(room).toBe(true);
    await moment(500);
    expect(now.fetches).toBe(2);
    // Somebody was faster than the first picture: that is no failure, and it is tried again at once.
    void makeRoom();
    now.end(err({ kind: 'DISCONNECTED', message: '' }));
    await moment(500);
    expect(now.fetches).toBe(3);
  });

  it('is fetched when somebody opens the app, and not before', async () => {
    const now = await setup();
    useLink.setState({ front: false });
    now.waiting = 1;
    now.news?.report(true);
    await moment(5000);
    expect(now.fetches).toBe(0);
    useLink.setState({ front: true });
    await moment();
    expect(now.fetches).toBe(1);
  });

  it('is left on the camera after three attempts, until somebody wants it', async () => {
    const now = await setup();
    now.waiting = 1;
    now.news?.report(true);
    for (const pause of [3500, 15_500, 60_000]) {
      now.end(err({ kind: 'CAMERA_BUSY', message: '' }));
      await moment(pause);
    }
    expect([now.fetches, seen().stage, seen().waiting, told()]).toEqual([3, 'closed', true, undefined]);
    againArrivals();
    expect(now.fetches).toBe(4);
  });

  it('says what only somebody themselves can change, once', async () => {
    const now = await setup();
    now.waiting = 1;
    now.news?.report(true);
    now.end(err({ kind: 'NO_ROOM', message: '' }));
    await moment();
    expect(told()).toMatch(/room/);
    await moment(60_000);
    expect(now.fetches).toBe(1);
  });
});

describe('the switch', () => {
  it('asks iOS first, and stays off when that says no', async () => {
    const now = await setup({ wanted: false });
    now.allowed = false;
    await wantArrivals(true);
    expect([now.wanted, seen().wanted, seen().turning]).toEqual([false, false, undefined]);
    expect(told()).toMatch(/Photos/);
    now.allowed = true;
    await wantArrivals(true);
    expect([now.wanted, seen().wanted]).toEqual([true, true]);
    expect(now.said.at(-1)).toBe('A new photo is waiting');
  });

  it('turned off, nothing is fetched any more', async () => {
    const now = await setup();
    await wantArrivals(false);
    now.waiting = 1;
    now.news?.report(true);
    await moment(5000);
    expect([now.wanted, now.fetches]).toEqual([false, 0]);
  });
});
