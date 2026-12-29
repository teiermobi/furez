import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BackupSummary } from '@frs/application';
import type { AppError } from '../../shared/api';
import { say, type Strings } from '../../shared/i18n';
import { Note } from '../components/Flow';
import { Button, Empty, Sheet, Toolbar } from '../components/ui';
import { attempt, call, messageOf } from '../lib/api';
import { formatBytes, formatDateTime, formatTime } from '../lib/format';
import { strings, useStrings } from '../lib/language';
import { KEYS, useCamera } from '../lib/queries';
import { placeOf } from '../lib/places';
import { useUi } from '../lib/store';

export function BackupsView() {
  const t = useStrings();
  const place = placeOf('backups', t);
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const camera = useCamera();
  const backups = useQuery({ queryKey: KEYS.backups, queryFn: () => call('camera.backups') });
  const [restoring, setRestoring] = useState<BackupSummary>();
  const [busy, setBusy] = useState<'backup' | 'restore'>();
  const [error, setError] = useState<AppError>();

  const backup = async (): Promise<void> => {
    setBusy('backup');
    const reply = await attempt('camera.backup');
    setBusy(undefined);
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.backups });
    toast(strings().backups.stored, 'good');
  };
  const restore = async (target: BackupSummary): Promise<void> => {
    setBusy('restore');
    setError(undefined);
    const reply = await attempt('camera.restore', { backupId: target.id });
    setBusy(undefined);
    if (!reply.ok) {
      setError(reply.error);
      return;
    }
    setRestoring(undefined);
    await client.invalidateQueries({ queryKey: KEYS.camera });
    await client.invalidateQueries({ queryKey: KEYS.backups });
    toast(strings().backups.restored, 'good');
  };

  const list = backups.data ?? [];
  const days = groupByDay(list, t);
  return (
    <div className="flex h-full flex-col">
      <Toolbar title={place.name} line={place.line}>
        <Button tone="quiet" disabled={!camera.data || busy !== undefined} onClick={() => void backup()}>
          {busy === 'backup' ? t.backups.saving : t.backups.now}
        </Button>
      </Toolbar>
      <div className="scroll-area min-h-0 flex-1">
        <div className="flex max-w-[1000px] flex-col gap-10 pt-2 pb-16">
          <p className="page max-w-[calc(64ch+70px)] text-base text-dim">{t.backups.intro}</p>

          {backups.isSuccess && list.length === 0 ? (
            <Empty title={t.backups.emptyTitle}>{t.backups.emptyText}</Empty>
          ) : (
            days.map(([day, entries]) => (
              <section key={day} className="page flex flex-col gap-2">
                <h2 className="text-sm text-faint">{day}</h2>
                <ul className="flex flex-col">
                  {entries.map((entry) => (
                    <li
                      key={entry.id}
                      className="grid grid-cols-[56px_minmax(0,1fr)_auto] items-baseline gap-x-5 py-2.5"
                    >
                      <span className="text-base text-faint">{formatTime(entry.createdAt, t)}</span>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-md font-medium text-chalk">
                          {say(entry.reason, t)}
                        </span>
                        <span className="truncate text-sm text-faint">
                          {t.backups.from(
                            entry.camera.model,
                            entry.camera.firmware,
                            entry.camera.serialMasked,
                            formatBytes(entry.size, t),
                          )}
                          {entry.transport === 'bluetooth' && `, ${t.backups.overBluetooth}`}
                        </span>
                      </div>
                      {/* What came over Bluetooth goes back over Bluetooth, from its own view. */}
                      {entry.transport !== 'bluetooth' && (
                        <Button
                          tone="quiet"
                          disabled={!camera.data}
                          className="-my-2 -mr-3"
                          onClick={() => {
                            setError(undefined);
                            setRestoring(entry);
                          }}
                        >
                          {t.backups.restore}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>

      <Sheet
        open={restoring !== undefined}
        title={t.backups.restoreTitle}
        subtitle={restoring && t.backups.restoreOf(formatDateTime(restoring.createdAt, t))}
        width={560}
        dismissable={busy !== 'restore'}
        onClose={() => {
          setRestoring(undefined);
        }}
        footer={
          restoring && (
            <>
              <Button
                tone="quiet"
                disabled={busy === 'restore'}
                onClick={() => {
                  setRestoring(undefined);
                }}
              >
                {t.common.cancel}
              </Button>
              <Button tone="primary" disabled={busy === 'restore'} onClick={() => void restore(restoring)}>
                {busy === 'restore' ? t.backups.restoring : t.backups.restore}
              </Button>
            </>
          )
        }
      >
        {restoring && (
          <div className="flex flex-col gap-4">
            <p className="text-base text-dim">{t.backups.restoreText}</p>
            {error && <Note tone="warn">{say(error.message, t)}</Note>}
          </div>
        )}
      </Sheet>
    </div>
  );
}

/** Backups by the day they were made, newest first, as the list arrives. */
function groupByDay(list: readonly BackupSummary[], t: Strings): [string, BackupSummary[]][] {
  const format = new Intl.DateTimeFormat(t.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const days = new Map<string, BackupSummary[]>();
  for (const entry of list) {
    const day = format.format(new Date(entry.createdAt));
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return [...days];
}
