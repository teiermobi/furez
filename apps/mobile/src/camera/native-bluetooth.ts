import {
  cameraError,
  isCameraErrorKind,
  type BluetoothBackup,
  type BluetoothFinding,
  type BluetoothPort,
  type BluetoothState,
  type CameraError,
} from '@frs/application';
import { err, ok, type Result } from '@frs/domain';
import { fromBase64, toBase64 } from '../core/base64';
import type { CameraLink, LinkAnswer } from '../../modules/camera-link';

const POWERS: readonly BluetoothState['power'][] = ['unknown', 'on', 'off', 'denied', 'unsupported'];

/** BluetoothPort over the native module, or none at all where there is no module: Android, for now. */
export function nativeBluetooth(link: CameraLink | null): BluetoothPort {
  return link ? new NativeBluetooth(link) : new NoBluetooth();
}

class NativeBluetooth implements BluetoothPort {
  constructor(private readonly link: CameraLink) {}

  async state(): Promise<Result<BluetoothState, CameraError>> {
    const state = await this.link.state();
    const power = POWERS.find((known) => known === state.power) ?? 'unknown';
    return ok({ power, camera: state.camera ?? null, ...(state.known ? { known: state.known } : {}) });
  }

  async scan(): Promise<Result<BluetoothFinding[], CameraError>> {
    return result(await this.link.scan());
  }

  async connect(id: string): Promise<Result<NonNullable<BluetoothState['camera']>, CameraError>> {
    return result(await this.link.connect(id));
  }

  async call(
    id: string,
    silence: (silent: boolean) => void,
  ): Promise<Result<NonNullable<BluetoothState['camera']>, CameraError>> {
    const heard = this.link.addListener('silence', ({ silent }) => {
      silence(silent);
    });
    try {
      return result(await this.link.call(id));
    } finally {
      heard.remove();
    }
  }

  disconnect(): Promise<void> {
    return this.link.disconnect();
  }

  async backup(): Promise<Result<BluetoothBackup, CameraError>> {
    const answer = result(await this.link.backup());
    if (!answer.ok) return answer;
    return ok({ size: answer.value.size, wire: fromBase64(answer.value.wire) });
  }

  async restore(wire: Uint8Array): Promise<Result<true, CameraError>> {
    return result(await this.link.restore(toBase64(wire)));
  }

  async offer(
    wire: Uint8Array,
    progress: (share: number) => void = () => undefined,
    fast = false,
  ): Promise<Result<true, CameraError>> {
    const heard = this.link.addListener('offered', ({ sent, total }) => {
      if (total > 0) progress(sent / total);
    });
    try {
      const answer = result(await this.link.offer(toBase64(wire), fast));
      return answer.ok ? ok(true) : answer;
    } finally {
      heard.remove();
    }
  }
}

class NoBluetooth implements BluetoothPort {
  state(): Promise<Result<BluetoothState, CameraError>> {
    return Promise.resolve(ok({ power: 'unsupported', camera: null }));
  }

  scan(): Promise<Result<never, CameraError>> {
    return notYet();
  }

  connect(): Promise<Result<never, CameraError>> {
    return notYet();
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  backup(): Promise<Result<never, CameraError>> {
    return notYet();
  }

  restore(): Promise<Result<never, CameraError>> {
    return notYet();
  }

  offer(): Promise<Result<never, CameraError>> {
    return notYet();
  }
}

function notYet(): Promise<Result<never, CameraError>> {
  return Promise.resolve(err(cameraError('BLUETOOTH_OFF', 'Bluetooth ist hier noch nicht verfügbar.')));
}

function result<T>(answer: LinkAnswer<T>): Result<T, CameraError> {
  if (answer.ok) return ok(answer.value);
  const { kind, message } = answer;
  return err(cameraError(isCameraErrorKind(kind) ? kind : 'INTERNAL', message));
}
