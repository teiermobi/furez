import { describe, expect, it } from 'vitest';
import { parseFsMap, SLOT_PROPERTY } from '@frs/domain';
import mapJson from '../../domain/maps/fs-map.x-e5.json';
import { SimulatedCamera } from './simulator';

const map = parseFsMap(mapJson);

describe('SimulatedCamera', () => {
  it('locks DR and tones while D-Range Priority is on, like the X-E5', async () => {
    const camera = new SimulatedCamera({ map });
    await camera.writeSlot(1, [{ code: SLOT_PROPERTY.dynamicRangePriority, value: 2 }]);
    const report = await camera.writeSlot(1, [{ code: SLOT_PROPERTY.highlight, value: 10 }], 'Name');
    expect(report.ok && report.value.completed).toBe(false);
    expect(report.ok && report.value.results[0]?.response).toBe('0x201C');
    expect(report.ok && report.value.after.name).not.toBe('Name');
  });

  it('refuses unknown slots and files of the wrong size', async () => {
    const camera = new SimulatedCamera({ map });
    expect((await camera.writeSlot(9, [])).ok).toBe(false);
    expect((await camera.restoreSettingsFile(new Uint8Array(3))).ok).toBe(false);
  });

  it('is gone when unplugged and back when plugged in', async () => {
    const camera = new SimulatedCamera({ map, latency: 1 });
    camera.faults.unplugged = true;
    expect(await camera.status()).toEqual({ ok: true, value: undefined });
    expect((await camera.readSettingsFile()).ok).toBe(false);
    camera.plug(true);
    expect((await camera.status()).ok && (await camera.readSlots()).ok).toBe(true);
  });

  it('in card-reader mode leaves the USB mode unanswered, like the X-E5', async () => {
    const camera = new SimulatedCamera({ map });
    camera.cardReader = true;
    const status = await camera.status();
    expect(status.ok && status.value?.usbMode.allowsSettingsAccess).toBe(false);
    expect(status.ok && status.value?.usbMode.raw).toBeUndefined();
  });

  it('counts restores in its bookkeeping bytes', async () => {
    const camera = new SimulatedCamera({ map });
    const file = await camera.readSettingsFile();
    const report = await camera.restoreSettingsFile(file.ok ? file.value : new Uint8Array());
    expect(report.ok && report.value.after[5956]).toBe(((file.ok ? (file.value[5956] ?? 0) : 0) + 1) & 0xff);
  });
});
