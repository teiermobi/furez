import Constants from 'expo-constants';
import { cameraLink } from '../../modules/camera-link';

/*
 * What someone can send when something goes wrong: the last steps of the connection to the camera, and how evenly the
 * dial ran. No names, no ids, no values. It stays in memory and leaves the phone only through the person's own hands.
 */

const MOST = 40;
const lines: string[] = [];

export function noteTurn(frames: number, usual: number, longest: number): void {
  lines.push(`Dial: ${frames} frames, ${usual.toFixed(1)} ms each, longest ${longest.toFixed(1)} ms`);
  if (lines.length > MOST) lines.shift();
}

/** Beside the steps of the connection, in their order. */
export function noteCamera(line: string): void {
  cameraLink?.note(line);
}

export function copyLog(): void {
  const version = Constants.expoConfig?.version ?? '';
  cameraLink?.copy([`FUREZ ${version}`, ...cameraLink.notes(), ...lines].join('\n'));
}
