import Constants from 'expo-constants';
import { cameraLink } from '../../modules/camera-link';

/*
 * What someone can send when something goes wrong: the last steps of the connection to the camera. No names, no ids, no
 * values. It leaves the phone only through the person's own hands.
 */

/** Beside the steps of the connection, in their order. */
export function noteCamera(line: string): void {
  cameraLink?.note(line);
}

export function copyLog(): void {
  const version = Constants.expoConfig?.version ?? '';
  cameraLink?.copy([`FUREZ ${version}`, ...cameraLink.notes()].join('\n'));
}
