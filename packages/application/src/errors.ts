/**
 * Every way a camera operation can fail, with a German message for the person. Kinds from fuji-bridge
 * (BridgeError.kind) pass through unchanged; the rest come from the use cases.
 */
export const CAMERA_ERROR_KINDS = [
  // fuji-bridge
  'NO_CAMERA',
  'DISCONNECTED',
  'TIMEOUT',
  'SESSION_FAILED',
  'TRANSPORT',
  'CAMERA_BUSY',
  'PTP_ERROR',
  'MALFORMED_DATA',
  'SLOTS_UNAVAILABLE',
  'INVALID_SETTINGS_FILE',
  'MODEL_MISMATCH',
  'SIZE_MISMATCH',
  'INVALID_PARAMS',
  'INVALID_MAP',
  'MEDIA_UNAVAILABLE',
  'MEDIA_NOT_FOUND',
  // fuji-bridge over Bluetooth
  'BLUETOOTH_OFF',
  'BLUETOOTH_DENIED',
  'PAIRING_FAILED',
  'TRANSFER_FAILED',
  // fuji-bridge over the camera's Wi-Fi
  'NOT_PAIRED',
  'NETWORK_FAILED',
  'NETWORK_DENIED',
  'INTERNAL',
  // desktop
  'BRIDGE_UNAVAILABLE',
  // use cases
  'UNSUPPORTED_CAMERA',
  'UNVERIFIED_FIRMWARE',
  'WRONG_USB_MODE',
  'OTHER_CAMERA',
  'STALE_PLAN',
  'OPERATION_PENDING',
  'BACKUP_FAILED',
  'VERIFY_FAILED_ROLLED_BACK',
  'ROLLBACK_FAILED',
  'BACKUP_NOT_FOUND',
  'NEEDS_USB_BACKUP',
  'NOT_TRIED_YET',
  'UNPROVEN_FIELDS',
  /** Written over Bluetooth, but the look afterwards did not succeed. */
  'UNVERIFIED',
] as const;

export type CameraErrorKind = (typeof CAMERA_ERROR_KINDS)[number];

export interface CameraError {
  kind: CameraErrorKind;
  message: string;
  /** Technical detail for the log and the "Details" disclosure. */
  detail?: string;
}

export function cameraError(kind: CameraErrorKind, message: string, detail?: string): CameraError {
  return detail === undefined ? { kind, message } : { kind, message, detail };
}

export function isCameraErrorKind(kind: string): kind is CameraErrorKind {
  return (CAMERA_ERROR_KINDS as readonly string[]).includes(kind);
}
