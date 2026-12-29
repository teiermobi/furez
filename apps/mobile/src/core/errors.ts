import type { CameraError } from '@frs/application';
import type { Strings } from '../i18n/strings';

/**
 * The use cases speak German and of a Mac. On the phone every kind of failure has its own sentence in both languages;
 * the original text is only kept as a detail.
 */
export function cameraErrorText(error: CameraError, t: Strings): string {
  const texts: Readonly<Partial<Record<string, string>>> = t.errors;
  return texts[error.kind] ?? t.errors.OTHER;
}
