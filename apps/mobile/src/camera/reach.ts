import type {
  BluetoothFinding,
  BluetoothService,
  BluetoothStage,
  CameraError,
  CameraErrorKind,
} from '@frs/application';
import { ok, type Result } from '@frs/domain';

/** The camera is off or out of reach. Everything else a person has to read. */
const NOT_THERE: readonly CameraErrorKind[] = ['NO_CAMERA', 'DISCONNECTED', 'TIMEOUT'];

export const isNotThere = (kind: CameraErrorKind): boolean => NOT_THERE.includes(kind);

/**
 * Straight to the camera this phone knows. In live view a camera is often not heard by a search, but it answers within
 * two seconds when it is called. `away` means: now a search is worth it.
 */
export async function direct(
  service: Pick<BluetoothService, 'connect'>,
  known: string,
): Promise<Result<BluetoothStage | 'away', CameraError>> {
  const stage = await service.connect(known);
  return !stage.ok && isNotThere(stage.error.kind) ? ok('away') : stage;
}

/** A search also names the known camera when it has not heard it, without any signal. That one was just called. */
export function heard(found: BluetoothFinding[], called: string | undefined): BluetoothFinding[] {
  return found.filter(({ id, signal }) => id !== called || signal !== 0);
}
