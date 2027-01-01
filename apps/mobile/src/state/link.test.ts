import { cameraError } from '@frs/application';
import { err, ok } from '@frs/domain';
import { beforeEach, expect, it, vi } from 'vitest';
import { host, letGo, makeRoom, occupy, seen, tie, untie, useLink, wantBack } from './link';

/** A camera and the rest of the app in a few variables. */
function setup({ stays = false } = {}) {
  const now = {
    linked: false,
    free: true,
    holds: false,
    away: false,
    stays,
    calls: 0,
    came: 0,
    sentAway: [] as boolean[],
    answer: (() => undefined) as (there: boolean) => void,
  };
  tie({
    allowed: () => true,
    wanted: () => true,
    known: () => Promise.resolve('one'),
    call: () => {
      now.calls += 1;
      return new Promise((resolve) => {
        now.answer = (there) => {
          now.linked = there;
          resolve(there ? ok(true) : err(cameraError('DISCONNECTED', '')));
        };
      });
    },
    hangUp: () => {
      now.answer(false);
      now.linked = false;
      return Promise.resolve();
    },
    look: () =>
      Promise.resolve({ power: 'on', camera: now.linked ? { model: 'X-E5', firmware: '01.12' } : null }),
    free: () => now.free,
    holds: () => now.holds,
    stays: () => now.stays,
    away: () => Promise.resolve(now.away),
    came: () => (now.came += 1),
    sentAway: (away) => now.sentAway.push(away),
  });
  return now;
}
const moment = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  return async () => {
    seen(false);
    await untie();
    vi.useRealTimers();
  };
});

it('calls the camera as soon as the app is in front, and again when it has gone', async () => {
  const now = setup();
  await moment(5000);
  expect(now.calls).toBe(0);
  seen(true);
  await moment();
  expect([now.calls, useLink.getState().phase]).toEqual([1, 'calling']);
  now.answer(true);
  await moment();
  expect([now.came, useLink.getState().phase]).toEqual([1, 'here']);
  now.linked = false;
  await moment(1500);
  expect([now.calls, useLink.getState().phase]).toEqual([2, 'calling']);
});

it('leaves the camera alone while something else is going on, and when somebody has sent it away', async () => {
  const now = setup();
  now.free = false;
  seen(true);
  await moment(5000);
  expect(now.calls).toBe(0);
  now.free = true;
  const over = occupy();
  await moment(5000);
  expect(now.calls).toBe(0);
  over();
  over();
  await moment(1500);
  expect(now.calls).toBe(1);
  await letGo();
  await moment(5000);
  expect([now.calls, useLink.getState().letGo]).toEqual([1, true]);
  wantBack();
  await moment();
  expect([now.calls, useLink.getState().letGo]).toEqual([2, false]);
});

it('ends a call at once when the app is left, and a connection after a while', async () => {
  const now = setup();
  seen(true);
  await moment();
  seen(false);
  await moment();
  expect(useLink.getState().phase).toBe('idle');
  seen(true);
  await moment();
  now.answer(true);
  await moment();
  // Back in time.
  seen(false);
  await moment();
  expect(now.linked).toBe(true);
  // The trial waits for the camera to be switched off: nothing else may look like that.
  Object.assign(now, { away: true, holds: true });
  seen(false);
  await moment();
  expect(now.linked).toBe(true);
  now.holds = false;
  seen(false);
  await moment();
  expect(now.linked).toBe(false);
});

it('lets a call that is being answered through before something else begins', async () => {
  const now = setup();
  seen(true);
  await moment();
  let silent: boolean | undefined;
  void makeRoom().then((was) => (silent = was));
  await moment();
  expect(silent).toBeUndefined();
  now.answer(true);
  await moment();
  expect([silent, now.linked]).toEqual([false, true]);
});

it('keeps the camera also in the background where its new photos are to come by themselves', async () => {
  const now = setup();
  seen(true);
  await moment();
  now.answer(true);
  await moment();
  Object.assign(now, { away: true, stays: true });
  seen(false);
  await moment(60_000);
  expect(now.linked).toBe(true);
  // Switched off and on again, the phone calls it there, and not the pages: both would be in each other's way.
  now.linked = false;
  await moment(5000);
  expect(now.calls).toBe(1);
  seen(true);
  await moment();
  expect([now.calls, useLink.getState().phase]).toEqual([2, 'calling']);
  // A call of the pages that is still under way ends there.
  seen(false);
  await moment();
  expect(useLink.getState().phase).toBe('idle');
});

it('tells the phone when somebody has sent the camera away, and when they want it again', async () => {
  const now = setup({ stays: true });
  seen(true);
  await letGo();
  wantBack();
  expect(now.sentAway).toEqual([false, true, false]);
});

it('asks whoever uses the camera on the side to make way first', async () => {
  const now = setup();
  const order: string[] = [];
  let done = (): void => undefined;
  host(() => {
    order.push('asked');
    return new Promise((resolve) => (done = resolve));
  });
  void makeRoom().then(() => order.push('room'));
  await moment();
  expect(order).toEqual(['asked']);
  done();
  await moment();
  expect(order).toEqual(['asked', 'room']);
  host(() => Promise.resolve());
  expect(now.calls).toBe(0);
});
