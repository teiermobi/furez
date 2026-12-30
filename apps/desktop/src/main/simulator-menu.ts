import type { MenuItemConstructorOptions } from 'electron';
import type { SimulatedBluetooth, SimulatedCamera } from '@frs/application';
import type { EventName, Events } from '../shared/api';
import type { Strings } from '../shared/i18n';
import type { SimulatedMedia } from './sim-media';
import type { SimulatedWireless } from './sim-wireless';

export interface Simulated {
  camera: SimulatedCamera;
  /** The simulated camera's card. */
  media: SimulatedMedia;
  bluetooth: SimulatedBluetooth;
  wireless: SimulatedWireless;
}

/** So long the simulated camera writes into its memory. */
const WRITING_MS = 4000;

/** The Simulator menu: what one would do to a real camera by hand, and the faults one would rather not. */
export function simulatorMenu(
  { camera, media, bluetooth, wireless }: Simulated,
  t: Strings,
  send: <E extends EventName>(name: E, payload: Events[E]) => void,
): MenuItemConstructorOptions {
  const { simulated } = t.menu;
  const changed = (attached: boolean): void => {
    send('camera.changed', { attached, name: 'X-E5' });
  };
  return {
    label: t.menu.simulator,
    submenu: [
      {
        label: simulated.plug,
        click: () => {
          camera.plug(true);
          changed(true);
        },
      },
      {
        label: simulated.unplug,
        click: () => {
          camera.plug(false);
          changed(false);
        },
      },
      {
        label: simulated.cardReader,
        type: 'checkbox',
        checked: camera.cardReader,
        click: (item) => {
          camera.cardReader = item.checked;
          changed(true);
        },
      },
      {
        label: simulated.emptyCard,
        type: 'checkbox',
        checked: media.empty,
        click: (item) => {
          media.empty = item.checked;
          changed(true);
        },
      },
      { type: 'separator' },
      {
        label: simulated.powerCycle,
        click: () => {
          bluetooth.powerCycle();
        },
      },
      {
        label: simulated.refusePairing,
        click: () => {
          bluetooth.faults.refusePairing = true;
        },
      },
      {
        label: simulated.corruptTransfer,
        click: () => {
          bluetooth.faults.corruptRestores = 1;
        },
      },
      {
        label: simulated.cutTransfer,
        click: () => {
          bluetooth.faults.cutRestore = true;
        },
      },
      {
        label: simulated.offAfterTransfer,
        click: () => {
          bluetooth.faults.offAfterRestore = true;
        },
      },
      {
        label: simulated.askForOk,
        type: 'checkbox',
        checked: wireless.asks,
        click: (item) => {
          wireless.asks = item.checked;
        },
      },
      {
        label: simulated.loseWifi,
        click: () => {
          wireless.lose('off');
        },
      },
      {
        label: simulated.switchOff,
        click: () => {
          wireless.lose('gone');
        },
      },
      { type: 'separator' },
      {
        label: simulated.pullCable,
        click: () => {
          camera.faults.disconnectAfterWrites = 3;
        },
      },
      {
        label: simulated.refuseValue,
        click: () => {
          camera.faults.refuseCode = '0xD1A0';
        },
      },
      {
        label: simulated.corruptReading,
        type: 'checkbox',
        checked: camera.faults.corruptRestore === true,
        click: (item) => {
          camera.faults.corruptRestore = item.checked;
        },
      },
      { type: 'separator' },
      {
        label: simulated.pressOk,
        click: () => {
          camera.receiver?.press(WRITING_MS);
        },
      },
      {
        label: simulated.pressBack,
        click: () => {
          camera.receiver?.putOff();
        },
      },
      {
        label: simulated.losePart,
        click: () => {
          if (camera.receiver) camera.receiver.faults.loseParts = 1;
        },
      },
      {
        label: simulated.failWriting,
        click: () => {
          if (camera.receiver) camera.receiver.faults.failWriting = 1;
        },
      },
    ],
  };
}
