import type { CameraError } from '@frs/application';
import type { Strings } from '../i18n/strings';

/**
 * The use cases speak German and of a Mac. On the phone every kind of failure has its own sentence in both languages;
 * the original text is only kept as a detail.
 */
export function cameraErrorText(error: CameraError, t: Strings): string {
  if (error.kind === 'PAIRING_FAILED') return pairingText(error.message, t);
  const texts: Readonly<Partial<Record<string, string>>> = t.errors;
  return texts[error.kind] ?? t.errors.OTHER;
}

/** The same for photos: there the way is another one, and with it what helps. */
export function photoProblemText(kind: string, t: Strings): string {
  const texts: Readonly<Partial<Record<string, string>>> = { ...t.errors, ...t.photos.problems };
  return texts[kind] ?? t.errors.OTHER;
}

/** Pairing fails for three reasons, and each asks for something else. FujiBridgeCore says which one in its text. */
function pairingText(message: string, t: Strings): string {
  if (message.includes('noch nicht an')) return t.errors.PAIRING_REFUSED;
  if (message.includes('kennen sich nicht mehr')) return t.errors.PAIRING_LOST;
  if (message.includes('sechs Ziffern')) return t.errors.PAIRING_DIGITS;
  return t.errors.PAIRING_FAILED;
}
