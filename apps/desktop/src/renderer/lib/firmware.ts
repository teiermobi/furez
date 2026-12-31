import { INTERFACE_FOR } from '../../shared/api';
import { useStrings } from './language';
import { useCamera } from './queries';
import { useLastCamera } from './slots';

/**
 * Whether FUREZ is made for this camera, as far as is known from its last time on the cable. A camera that never was on
 * it counts as one that fits.
 */
export function useFirmware(): { known: string | undefined; fits: boolean } {
  const t = useStrings();
  const camera = useCamera();
  const last = useLastCamera((state) => state.last);
  const seen = camera.data ?? last;
  if (!seen) return { known: undefined, fits: true };
  return {
    known: t.interface.camera(seen.model, seen.firmware),
    fits: seen.model === INTERFACE_FOR.model && seen.firmware === INTERFACE_FOR.firmware,
  };
}
