import { expect, it } from 'vitest';
import { arrivalSign, Attempts, type ArrivalLook } from './arrival';

const NOTHING: ArrivalLook = {
  stage: 'closed',
  waiting: false,
  linked: true,
  at: 1,
  count: 1,
  round: 0,
  shown: false,
};

it('says what is going on with a new photo, and nothing when there is none', () => {
  expect(arrivalSign(NOTHING)).toBeUndefined();
  expect(arrivalSign({ ...NOTHING, waiting: true, stage: 'network' })).toBe('comes');
  expect(arrivalSign({ ...NOTHING, waiting: true, stage: 'pictures', at: 2, count: 3, round: 1 })).toBe(
    'comes',
  );
  expect(arrivalSign({ ...NOTHING, round: 3, shown: true })).toBe('came');
  // For a moment only.
  expect(arrivalSign({ ...NOTHING, round: 3 })).toBeUndefined();
});

it('says that one waits only while the camera is there to hand it over', () => {
  expect(arrivalSign({ ...NOTHING, waiting: true })).toBe('waits');
  expect(arrivalSign({ ...NOTHING, waiting: true, linked: false })).toBeUndefined();
  // What has just come is the better news.
  expect(arrivalSign({ ...NOTHING, waiting: true, round: 1, shown: true })).toBe('came');
});

it('tries again after a while, and then no more until the camera reports something', () => {
  const attempts = new Attempts();
  expect(attempts.may(0)).toBe(true);
  expect(attempts.failed('CAMERA_BUSY', '', 0)).toBe(false);
  expect([attempts.may(2999), attempts.may(3000)]).toEqual([false, true]);
  expect(attempts.failed('NETWORK_FAILED', 'iOS findet es nicht', 3000)).toBe(false);
  expect([attempts.may(17_999), attempts.may(18_000)]).toEqual([false, true]);
  expect(attempts.failed('CAMERA_BUSY', '', 18_000)).toBe(false);
  expect(attempts.may(1e9)).toBe(false);
  attempts.forgive();
  expect(attempts.may(18_000)).toBe(true);
});

it('asks nobody twice for what only they can change, and says so', () => {
  for (const [kind, message] of [
    ['NETWORK_DENIED', ''],
    ['NO_ROOM', ''],
    ['NETWORK_FAILED', 'Das Verbinden wurde abgelehnt'],
  ] as const) {
    const attempts = new Attempts();
    expect(attempts.failed(kind, message, 0)).toBe(true);
    expect(attempts.may(1e9)).toBe(false);
  }
});
