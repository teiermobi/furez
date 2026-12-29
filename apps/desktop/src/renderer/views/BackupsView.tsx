import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BackupSummary } from '@frs/application';
import { Note } from '../components/Flow';
import { Button, Empty, Sheet, Toolbar } from '../components/ui';
import { attempt, call } from '../lib/api';
import { formatBytes, formatDateTime } from '../lib/format';
import { KEYS, useCamera } from '../lib/queries';
import { placeOf } from '../lib/places';
import { useUi } from '../lib/store';

const PLACE = placeOf('backups');

export function BackupsView() {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const camera = useCamera();
  const backups = useQuery({ queryKey: KEYS.backups, queryFn: () => call('camera.backups') });
  const [restoring, setRestoring] = useState<BackupSummary>();
  const [busy, setBusy] = useState<'backup' | 'restore'>();
  const [error, setError] = useState<string>();

  const backup = async (): Promise<void> => {
    setBusy('backup');
    const reply = await attempt('camera.backup');
    setBusy(undefined);
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.backups });
    toast('Backup gesichert', 'good');
  };
  const restore = async (target: BackupSummary): Promise<void> => {
    setBusy('restore');
    setError(undefined);
    const reply = await attempt('camera.restore', { backupId: target.id });
    setBusy(undefined);
    if (!reply.ok) {
      setError(reply.error.message);
      return;
    }
    setRestoring(undefined);
    await client.invalidateQueries({ queryKey: KEYS.camera });
    await client.invalidateQueries({ queryKey: KEYS.backups });
    toast('Backup zurückgespielt und geprüft', 'good');
  };

  const list = backups.data ?? [];
  const days = groupByDay(list);
  return (
    <div className="flex h-full flex-col">
      <Toolbar title={PLACE.name} line={PLACE.line}>
        <Button tone="quiet" disabled={!camera.data || busy !== undefined} onClick={() => void backup()}>
          {busy === 'backup' ? 'Sichere …' : 'Jetzt sichern'}
        </Button>
      </Toolbar>
      <div className="scroll-area min-h-0 flex-1">
        <div className="flex max-w-[1000px] flex-col gap-10 pt-2 pb-16">
          <p className="page max-w-[calc(64ch+70px)] text-base text-dim">
            Vor jedem Übertragen sichert die App alle Einstellungen der Kamera. Ein Backup passt nur auf die
            Kamera, von der es stammt.
          </p>

          {backups.isSuccess && list.length === 0 ? (
            <Empty title="Noch kein Backup">
              Das erste entsteht beim ersten Übertragen, oder jetzt mit einer verbundenen Kamera.
            </Empty>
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
                      <span className="text-base text-faint">{TIME.format(new Date(entry.createdAt))}</span>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-md font-medium text-chalk">{entry.reason}</span>
                        <span className="truncate text-sm text-faint">
                          Fujifilm {entry.camera.model}, Firmware {entry.camera.firmware}, Seriennummer{' '}
                          {entry.camera.serialMasked}, {formatBytes(entry.size)}
                          {entry.transport === 'bluetooth' && ', über Bluetooth'}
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
                          Zurückspielen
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
        title="Backup zurückspielen?"
        subtitle={restoring && `Stand vom ${formatDateTime(restoring.createdAt)}`}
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
                Abbrechen
              </Button>
              <Button tone="primary" disabled={busy === 'restore'} onClick={() => void restore(restoring)}>
                {busy === 'restore' ? 'Spiele zurück …' : 'Zurückspielen'}
              </Button>
            </>
          )
        }
      >
        {restoring && (
          <div className="flex flex-col gap-4">
            <p className="text-base text-dim">
              Alle Einstellungen der Kamera werden auf diesen Stand gesetzt. Vorher sichert die App den
              jetzigen Stand, danach liest sie zurück und vergleicht.
            </p>
            {error && <Note tone="warn">{error}</Note>}
          </div>
        )}
      </Sheet>
    </div>
  );
}

const DAY = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Backups by the day they were made, newest first, as the list arrives. */
function groupByDay(list: readonly BackupSummary[]): [string, BackupSummary[]][] {
  const days = new Map<string, BackupSummary[]>();
  for (const entry of list) {
    const day = DAY.format(new Date(entry.createdAt));
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return [...days];
}
