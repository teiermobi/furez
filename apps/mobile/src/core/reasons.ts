import type { BackupReasons } from '@frs/application';
import type { Strings } from '../i18n/strings';

/** Why a backup was made is kept as a code, so that it reads right in either language later on. */
export const REASON_CODES: BackupReasons = {
  trial: 'trial',
  manual: 'manual',
  restore: 'restore',
  update: 'update',
  write: (label) => `write:${label}`,
};

export function reasonText(code: string, t: Strings): string {
  if (code.startsWith('write:')) return t.backups.write(code.slice('write:'.length));
  if (code === 'trial' || code === 'manual' || code === 'restore' || code === 'update')
    return t.backups[code];
  return code;
}

/** What an interrupted operation was about, as the journal names it. */
export function targetText(target: string, t: Strings): string {
  if (target === 'Bluetooth-Probe') return t.camera.trialName;
  if (target === 'Backup') return t.camera.backupName;
  return target;
}
