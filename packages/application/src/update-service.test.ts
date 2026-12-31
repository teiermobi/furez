import { describe, expect, it } from 'vitest';
import { madeUpInterface, parseBankMap, parseFsMap, readUpdateAnswer, rotatingSum } from '@frs/domain';
import bankJson from '../../domain/maps/bank-map.x-e5.json';
import mapJson from '../../domain/maps/fs-map.x-e5.json';
import { BluetoothService, type BluetoothStep } from './bluetooth-service';
import { CameraService } from './camera-service';
import { MemoryBackupStore, MemoryBluetoothTrust, MemoryJournal, webCryptoHasher } from './memory';
import type { Compressor } from './ports';
import { SimulatedBluetooth } from './simulated-bluetooth';
import { SimulatedCamera, type SimulatorOptions } from './simulator';
import { UpdateService, type UpdateProgress } from './update-service';

const fsMap = parseFsMap(mapJson);
const bankMap = parseBankMap(bankJson);
/** As large as the first real one. */
const update = madeUpInterface({ version: '1.2.1', name: 'FUREZ', program: 24_000, piece: 66_000 });

/** Stands for zlib: two marker bytes in front. */
const compressor: Compressor = {
  deflate: (bytes) => Promise.resolve(Uint8Array.from([0x78, 0x9c, ...bytes])),
  inflate: (wire) => Promise.resolve(wire.slice(2)),
};

let counter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
const clock = { now: () => new Date('2026-12-30T10:00:00.000Z') };

function setup(options: Partial<SimulatorOptions> = {}) {
  const camera = new SimulatedCamera({ map: fsMap, bankMap, interfaceVersion: '1.2.0', ...options });
  const backups = new MemoryBackupStore();
  const journal = new MemoryJournal();
  const shared = { backups, journal, clock, ids, fsMap };
  const usb = new CameraService({
    camera,
    ...shared,
    hasher: webCryptoHasher,
    options: () => ({ allowUnverifiedFirmware: true }),
  });
  const radio = new SimulatedBluetooth(camera, compressor);
  const steps: BluetoothStep[] = [];
  const bluetooth = new BluetoothService({
    ...shared,
    bluetooth: radio,
    compressor,
    trust: new MemoryBluetoothTrust(),
    bankMap,
    step: (step) => steps.push(step),
    withoutUsb: { hasher: webCryptoHasher },
    busyPause: 0,
  });
  const progress: UpdateProgress[] = [];
  const told = (next: UpdateProgress): void => {
    progress.push(next);
  };
  const cable = new UpdateService({ through: (work) => usb.forUpdate(work), progress: told });
  const air = new UpdateService({ through: (work) => bluetooth.forUpdate(work), progress: told });
  const receiver = camera.receiver;
  const connect = async (): Promise<void> => {
    camera.plug(false);
    const connected = await bluetooth.connect('sim-0001');
    if (!connected.ok) throw new Error(connected.error.message);
  };
  return {
    camera,
    receiver: receiver!,
    backups,
    journal,
    usb,
    radio,
    bluetooth,
    steps,
    progress,
    cable,
    air,
    connect,
  };
}

const offers = (calls: readonly string[]): number => calls.filter((call) => call.startsWith('offer')).length;

describe('an update over the cable', () => {
  it('goes from the question to the page, and runs after switching off and on', async () => {
    const { camera, receiver, backups, cable, progress } = setup();
    expect(await cable.ask()).toMatchObject({ ok: true, value: { version: '1.2.0', state: 'none' } });
    const sent = await cable.send(update);
    expect(sent).toMatchObject({
      ok: true,
      value: { version: '1.2.0', state: 'offered', sum: rotatingSum(update) },
    });
    // One question, for the answer to it is still there, and two parts.
    expect(offers(camera.calls)).toBe(3);
    expect(progress.at(0)).toEqual({ sent: 0, total: update.length });
    expect(progress.at(-1)).toEqual({ sent: update.length, total: update.length });
    // Nothing has been written so far: that takes the button on the camera.
    expect(receiver.state).toBe('offered');
    receiver.press();
    expect(await cable.look()).toMatchObject({ ok: true, value: { version: '1.2.0', state: 'written' } });
    receiver.press();
    expect(await cable.look()).toMatchObject({ ok: true, value: { state: 'written' } });
    receiver.restart();
    expect(await cable.look()).toEqual({ ok: true, value: undefined });
    expect(await cable.ask()).toMatchObject({ ok: true, value: { version: '1.2.1', state: 'none' } });
    // One backup for all of it, from before the first question.
    expect(backups.backups.map(({ reason }) => reason)).toEqual(['Vor dem Aktualisieren von FUREZ']);
    expect(backups.backups[0]?.settingsFile).toEqual(camera.peekFile());
  });

  it('opens a page again that was put off, without sending anything twice', async () => {
    const { camera, receiver, cable } = setup();
    await cable.send(update);
    receiver.putOff();
    expect(await cable.look()).toMatchObject({ ok: true, value: { state: 'later' } });
    const before = offers(camera.calls);
    expect(await cable.ask()).toMatchObject({ ok: true, value: { state: 'offered' } });
    expect(receiver.page).toBe('offered');
    receiver.putOff();
    expect(await cable.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
    expect(offers(camera.calls) - before).toBe(2);
  });

  it('sends nothing to a camera that already has this version or a later one, unless somebody wants just that', async () => {
    for (const interfaceVersion of ['1.2.1', '1.3.0']) {
      const { camera, receiver, cable } = setup({ interfaceVersion });
      const answer = { ok: true, value: { version: interfaceVersion, state: 'none' } };
      expect(await cable.send(update, { onlyNewer: true })).toMatchObject(answer);
      // The question alone.
      expect([offers(camera.calls), receiver.state]).toEqual([1, 'none']);
      expect(await cable.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
    }
    const { cable } = setup();
    expect(await cable.send(update, { onlyNewer: true })).toMatchObject({ value: { state: 'offered' } });
  });

  it('leaves alone what was put off for another file', async () => {
    const { receiver, cable } = setup();
    const other = madeUpInterface({ version: '1.2.2', name: 'FUREZ', program: 24_000, piece: 60_000 });
    await cable.send(update);
    receiver.putOff();
    const pages: unknown[] = [];
    const take = receiver.take.bind(receiver);
    receiver.take = (file) => {
      take(file);
      pages.push(receiver.page);
    };
    expect(await cable.send(other)).toMatchObject({ ok: true, value: { sum: rotatingSum(other) } });
    // The question, all parts but the last, and then the page for the new file.
    expect(pages.slice(0, -1).every((page) => page === undefined)).toBe(true);
    expect(pages.at(-1)).toBe('offered');
  });

  it('keeps saying that writing failed when the page is closed, and opens it again', async () => {
    const { receiver, cable } = setup();
    await cable.send(update);
    receiver.faults.failWriting = 1;
    receiver.press();
    receiver.putOff();
    expect(receiver.page).toBeUndefined();
    expect(await cable.look()).toMatchObject({ ok: true, value: { state: 'failed' } });
    expect(await cable.ask()).toMatchObject({ ok: true, value: { state: 'failed' } });
    expect(receiver.page).toBe('failed');
    receiver.press();
    expect(await cable.look()).toMatchObject({ ok: true, value: { state: 'written' } });
  });

  it('tells when the camera could not write it', async () => {
    const { receiver, cable } = setup();
    await cable.send(update);
    receiver.faults.failWriting = 1;
    receiver.press();
    expect(await cable.look()).toMatchObject({ ok: true, value: { state: 'failed' } });
    receiver.press();
    expect(await cable.look()).toMatchObject({ ok: true, value: { state: 'written' } });
  });

  it('sends lost parts again, smaller each time', async () => {
    const { camera, receiver, cable } = setup();
    await cable.ask();
    receiver.faults.loseParts = 2;
    expect(await cable.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
    // The question, two parts of up to 64 KB, both lost, then three of up to 32 KB.
    expect(offers(camera.calls)).toBe(1 + 2 + 3);
  });

  it('gives up when nothing arrives', async () => {
    const { receiver, cable } = setup();
    receiver.faults.largestPart = 100;
    expect(await cable.send(update)).toMatchObject({ ok: false, error: { kind: 'UPDATE_INCOMPLETE' } });
    expect(receiver.state).toBe('none');
  });

  it('can be stopped, and goes on where it was', async () => {
    const { camera, cable, progress } = setup();
    const push = progress.push.bind(progress);
    progress.push = (...next) => {
      cable.stop();
      return push(...next);
    };
    expect(await cable.send(update)).toMatchObject({ ok: false, error: { kind: 'UPDATE_STOPPED' } });
    progress.push = push;
    progress.length = 0;
    camera.calls.length = 0;
    expect(await cable.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
    expect(progress[0]?.sent).toBe(65_536);
    expect(offers(camera.calls)).toBe(1);
  });

  it('ends when the cable is pulled, and works again with it', async () => {
    const { camera, cable } = setup();
    camera.faults.disconnectOnOffer = true;
    expect(await cable.send(update)).toMatchObject({ ok: false, error: { kind: 'NO_CAMERA' } });
    camera.plug(true);
    expect(await cable.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
  });

  it('sends again what was lost when the camera was switched off in the middle', async () => {
    const { camera, receiver, cable, progress } = setup();
    let restarted = false;
    const push = progress.push.bind(progress);
    progress.push = (...next) => {
      if ((next[0]?.sent ?? 0) >= 65_536 && !restarted) {
        restarted = true;
        receiver.restart();
      }
      return push(...next);
    };
    expect(await cable.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
    expect(restarted).toBe(true);
    // The question, both parts, and the first one once more.
    expect(offers(camera.calls)).toBe(4);
  });
});

describe('what speaks against an update', () => {
  it('is a camera without the receiver', async () => {
    const { camera, cable } = setup({ interfaceVersion: undefined });
    const before = camera.peekFile();
    expect(await cable.ask()).toMatchObject({ ok: false, error: { kind: 'NO_RECEIVER' } });
    expect(await cable.send(update)).toMatchObject({ ok: false, error: { kind: 'NO_RECEIVER' } });
    expect(camera.peekFile()).toEqual(before);
  });

  it('is what the camera says itself', async () => {
    const { receiver, cable } = setup();
    receiver.faults.fromCard = true;
    expect(await cable.ask()).toMatchObject({ ok: false, error: { kind: 'UPDATE_FROM_CARD' } });
    receiver.faults = { noRoom: true };
    expect(await cable.send(update)).toMatchObject({ ok: false, error: { kind: 'UPDATE_NO_ROOM' } });
  });

  it('is a file that is no FUREZ: it is not even sent', async () => {
    const { camera, cable } = setup();
    const changed = update.slice();
    changed[5000] = (changed[5000] ?? 0) ^ 1;
    expect(await cable.send(changed)).toMatchObject({ ok: false, error: { kind: 'UPDATE_FILE' } });
    expect(camera.calls).toEqual([]);
  });

  it('is another firmware, whatever the settings allow', async () => {
    const { camera, cable } = setup({ firmware: '1.20' });
    expect(await cable.ask()).toMatchObject({ ok: false, error: { kind: 'UNVERIFIED_FIRMWARE' } });
    expect(offers(camera.calls)).toBe(0);
  });

  it('is an interrupted write that waits for its backup', async () => {
    const { journal, cable, camera } = setup();
    const identity = { model: 'X-E5', firmware: '1.12', serialMasked: '…', serialHash: 'x' };
    await journal.begin({
      id: 'a',
      kind: 'fsSlot',
      target: 'FS1',
      backupId: 'b',
      startedAt: '',
      camera: identity,
    });
    expect(await cable.ask()).toMatchObject({ ok: false, error: { kind: 'OPERATION_PENDING' } });
    expect(offers(camera.calls)).toBe(0);
  });
});

describe('an update over Bluetooth', () => {
  it('goes in smaller parts and needs no trial', async () => {
    const { radio, receiver, backups, air, connect } = setup();
    await connect();
    expect(await air.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
    // One question, and 90,048 bytes in parts of 16 KB.
    expect(offers(radio.calls)).toBe(1 + 6);
    expect(receiver.page).toBe('offered');
    expect(backups.backups.map(({ reason }) => reason)).toEqual([
      'Vor dem Aktualisieren von FUREZ über Bluetooth',
    ]);
  });

  it('asks only at the end what has arrived, and sends large pieces to a camera that takes them', async () => {
    for (const [interfaceVersion, part, length] of [
      ['1.2.3', 'offer', 6],
      ['1.2.4', 'offer fast', 3],
    ] as const) {
      const { radio, air, connect } = setup({ interfaceVersion });
      await connect();
      radio.calls.length = 0;
      await air.send(update);
      expect(radio.calls.filter((call) => call === 'backup' || call.startsWith('offer'))).toEqual([
        ...['backup', 'offer', 'backup'],
        ...Array.from({ length }, () => part),
        'backup',
      ]);
    }
  });

  it('goes slowly where large pieces do not get through', async () => {
    for (const faults of [{ refusesFast: true }, { losesFast: true }]) {
      const { radio, receiver, air, connect, progress } = setup({ interfaceVersion: '1.2.4' });
      await connect();
      radio.faults = faults;
      expect(await air.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
      const fast = radio.calls.filter((call) => call === 'offer fast').length;
      expect(fast).toBe(faults.refusesFast ? 1 : 3);
      expect(offers(radio.calls)).toBe(1 + fast + 6);
      expect(receiver.page).toBe('offered');
      expect(progress.at(-1)).toEqual({ sent: update.length, total: update.length });
    }
  });

  it('comes through dropped links, a menu that is open, and lost parts', async () => {
    const { radio, receiver, air, connect, steps } = setup();
    await connect();
    radio.faults = { menuOpen: 3, cutOffers: 2 };
    expect(await air.ask()).toMatchObject({ ok: true, value: { version: '1.2.0' } });
    radio.faults = { cutOffers: 1 };
    receiver.faults.loseParts = 1;
    expect(await air.send(update)).toMatchObject({ ok: true, value: { state: 'offered' } });
    expect(steps).toContain('waiting');
  });

  it('says what is in the way while the cable is in', async () => {
    const { camera, air, connect } = setup();
    await connect();
    camera.plug(true);
    expect(await air.ask()).toMatchObject({ ok: false, error: { kind: 'CAMERA_BUSY' } });
  });

  it('is not mixed with anything else', async () => {
    const { bluetooth, air, connect } = setup();
    await connect();
    const sending = air.send(update);
    expect(await bluetooth.backupNow()).toMatchObject({ ok: false, error: { kind: 'OPERATION_PENDING' } });
    expect((await sending).ok).toBe(true);
  });
});

describe('the answer of the camera', () => {
  it('gets into no backup, no comparison and no file that goes back', async () => {
    const { camera, usb, backups, cable } = setup();
    await cable.send(update);
    expect(readUpdateAnswer(camera.handedOut())).toBeDefined();
    const stored = await usb.backupNow('Manuell gesichert');
    if (!stored.ok) throw new Error(stored.error.message);
    expect(await usb.restoreBackup(stored.value.id)).toMatchObject({ ok: true });
    for (const { settingsFile } of backups.backups) expect(readUpdateAnswer(settingsFile)).toBeUndefined();
    expect(readUpdateAnswer(camera.peekFile())).toBeUndefined();
  });

  it('is not seen by the trial over Bluetooth either', async () => {
    const { camera, radio, bluetooth, backups, air, connect } = setup();
    await connect();
    await air.ask();
    expect(readUpdateAnswer(camera.handedOut())).toBeDefined();
    expect(await bluetooth.tryOut()).toEqual({ ok: true, value: 'returned' });
    for (const { settingsFile, wire } of backups.backups) {
      expect(readUpdateAnswer(settingsFile)).toBeUndefined();
      expect(await compressor.inflate(wire!, 0)).toEqual(settingsFile);
    }
    expect(readUpdateAnswer(camera.peekFile())).toBeUndefined();
    radio.powerCycle();
    await bluetooth.connect('sim-0001');
    expect(await bluetooth.confirmTrial()).toEqual({ ok: true, value: 'confirmed' });
  });
});
