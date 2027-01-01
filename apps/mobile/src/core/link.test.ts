import { cameraError, type BluetoothState, type CameraError, type CameraErrorKind } from '@frs/application';
import { err, ok, type Result } from '@frs/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraSign, Keeper, type LinkPhase } from './link';

/** A camera and a phone in a few variables. */
function setup() {
  const it = {
    power: 'on' as BluetoothState['power'],
    linked: false,
    allowed: true,
    wanted: true,
    known: 'one' as string | undefined,
    calls: 0,
    hangUps: 0,
    phases: [] as LinkPhase[],
    problem: undefined as CameraError | undefined,
    silence: (() => undefined) as (silent: boolean) => void,
    answer: (() => undefined) as (result: Result<unknown, CameraError>) => void,
  };
  const keeper = new Keeper({
    allowed: () => it.allowed,
    wanted: () => it.wanted,
    known: () => Promise.resolve(it.known),
    call: (_id, silence) => {
      it.calls += 1;
      it.silence = silence;
      return new Promise((resolve) => (it.answer = resolve));
    },
    hangUp: () => {
      it.hangUps += 1;
      it.linked = false;
      it.answer(err(cameraError('DISCONNECTED', '')));
      return Promise.resolve();
    },
    look: () =>
      Promise.resolve({
        power: it.power,
        camera: it.linked ? { model: 'X-E5', firmware: '01.12' } : null,
      }),
    changed: (phase, problem) => {
      it.phases.push(phase);
      it.problem = problem;
    },
    now: () => Date.now(),
  });
  const arrives = async (): Promise<void> => {
    it.linked = true;
    it.answer(ok(true));
    await vi.advanceTimersByTimeAsync(0);
  };
  const fails = async (kind: CameraErrorKind): Promise<void> => {
    it.answer(err(cameraError(kind, 'why')));
    await vi.advanceTimersByTimeAsync(0);
  };
  return { it, keeper, arrives, fails };
}

beforeEach(() => {
  vi.useFakeTimers();
  return () => vi.useRealTimers();
});

describe('the camera this phone knows', () => {
  it('is called once and waited for, however often somebody looks', async () => {
    const { it, keeper, arrives } = setup();
    await keeper.tend();
    it.silence(true);
    await keeper.tend();
    await keeper.tend();
    expect(it.calls).toBe(1);
    it.silence(false);
    await arrives();
    await keeper.tend();
    expect(it.phases).toEqual(['calling', 'silent', 'calling', 'here']);
    expect([it.calls, it.hangUps]).toEqual([1, 0]);
  });

  it('is called again when it was switched off', async () => {
    const { it, keeper, arrives } = setup();
    await keeper.tend();
    await arrives();
    it.linked = false;
    await keeper.tend();
    expect(it.calls).toBe(2);
    expect(it.phases).toEqual(['calling', 'here', 'calling']);
  });

  it('is left alone while iOS would have to ask, or when the phone has forgotten it', async () => {
    const { it, keeper } = setup();
    it.allowed = false;
    await keeper.tend();
    expect(it.phases).toEqual(['notAllowed']);
    it.allowed = true;
    it.known = undefined;
    await keeper.tend();
    expect(it.calls).toBe(0);
    expect([it.phases.at(-1), it.problem]).toEqual(['refused', undefined]);
  });

  it('is only looked after when nobody wants it, and called as soon as somebody does', async () => {
    const { it, keeper } = setup();
    it.wanted = false;
    await keeper.tend();
    expect([it.calls, it.phases]).toEqual([0, []]);
    it.linked = true;
    await keeper.tend();
    it.linked = false;
    await keeper.tend();
    expect([it.calls, it.phases]).toEqual([0, ['here', 'idle']]);
    it.wanted = true;
    await keeper.tend();
    expect(it.calls).toBe(1);
  });

  it('is called as soon as Bluetooth is on again', async () => {
    const { it, keeper, fails } = setup();
    await keeper.tend();
    it.power = 'off';
    await fails('BLUETOOTH_OFF');
    await keeper.tend();
    expect(it.phases).toEqual(['calling', 'bluetoothOff']);
    it.power = 'on';
    await keeper.tend();
    expect(it.phases.at(-1)).toBe('calling');
    expect(it.calls).toBe(2);
  });

  it('gets more and more time when it hangs up again and again', async () => {
    const { it, keeper, fails } = setup();
    const waited: number[] = [];
    for (let call = 1; call <= 6; call += 1) {
      const start = Date.now();
      while (it.calls < call) {
        await keeper.tend();
        if (it.calls < call) await vi.advanceTimersByTimeAsync(500);
      }
      waited.push(Date.now() - start);
      await fails('DISCONNECTED');
    }
    expect(waited).toEqual([0, 2_000, 5_000, 15_000, 30_000, 30_000]);
    // Nothing of that is told: for the person it is simply not there.
    expect(it.phases).toEqual(['calling', 'silent']);
  });

  it('is not called again when somebody has to do something first', async () => {
    const { it, keeper, fails } = setup();
    await keeper.tend();
    await fails('UNSUPPORTED_CAMERA');
    await vi.advanceTimersByTimeAsync(60_000);
    await keeper.tend();
    expect(it.calls).toBe(1);
    expect(it.phases.at(-1)).toBe('refused');
    expect(it.problem).toMatchObject({ kind: 'UNSUPPORTED_CAMERA' });
    keeper.forgive();
    await keeper.tend();
    expect(it.calls).toBe(2);
    expect(it.problem).toBeUndefined();
  });

  it('has to say twice in a row that it does not know this phone: waking up it seems to have forgotten it', async () => {
    const { it, keeper, arrives, fails } = setup();
    const says = async (): Promise<void> => {
      await vi.advanceTimersByTimeAsync(60_000);
      await keeper.tend();
      await fails('PAIRING_FAILED');
    };
    await says();
    expect(it.phases.at(-1)).toBe('silent');
    await vi.advanceTimersByTimeAsync(60_000);
    await keeper.tend();
    await arrives();
    expect(it.phases.at(-1)).toBe('here');
    it.linked = false;
    await says();
    expect([it.calls, it.phases.at(-1), it.problem]).toEqual([3, 'silent', undefined]);
    await says();
    expect([it.calls, it.phases.at(-1)]).toEqual([4, 'refused']);
    expect(it.problem).toMatchObject({ kind: 'PAIRING_FAILED' });
  });
});

describe('somebody who wants the connection for themselves', () => {
  it('does not wait for a camera that is silent', async () => {
    const { it, keeper } = setup();
    await keeper.tend();
    it.silence(true);
    expect(await keeper.makeRoom()).toBe(true);
    expect(it.hangUps).toBe(1);
    expect(it.phases.at(-1)).toBe('idle');
  });

  it('gets the call that is just being answered', async () => {
    const { it, keeper, arrives } = setup();
    await keeper.tend();
    const room = keeper.makeRoom();
    await vi.advanceTimersByTimeAsync(1_000);
    await arrives();
    expect(await room).toBe(false);
    expect([it.calls, it.hangUps, it.linked]).toEqual([1, 0, true]);
  });

  it('gets it also when it turns out to be silent, or when nobody calls', async () => {
    const { it, keeper } = setup();
    expect(await keeper.makeRoom()).toBe(false);
    await keeper.tend();
    const room = keeper.makeRoom();
    await vi.advanceTimersByTimeAsync(4_000);
    it.silence(true);
    expect(await room).toBe(true);
    expect(it.hangUps).toBe(1);
  });

  it('keeps a connection that is up when the calling stops', async () => {
    const { it, keeper, arrives } = setup();
    await keeper.tend();
    await arrives();
    await keeper.stop();
    expect([it.hangUps, it.linked]).toEqual([0, true]);
  });
});

it('says one thing about the camera, and nothing to somebody who has none', () => {
  const known = { paired: true, phase: 'silent', connected: false, photos: false, letGo: false } as const;
  expect(cameraSign({ ...known, paired: false })).toBeUndefined();
  expect(cameraSign({ ...known, phase: 'idle' })).toBeUndefined();
  expect(cameraSign(known)).toBe('silent');
  expect(cameraSign({ ...known, letGo: true })).toBe('letGo');
  expect(cameraSign({ ...known, photos: true })).toBe('here');
  expect(cameraSign({ ...known, phase: 'here', connected: true })).toBe('here');
  // Just gone: the next look says what has become of it.
  expect(cameraSign({ ...known, phase: 'here' })).toBeUndefined();
});
