import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PendingOperation } from '@frs/application';
import { Note } from '../components/Flow';
import { Button, Sheet } from '../components/ui';
import { attempt } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { KEYS, useCamera, usePending } from '../lib/queries';
import { useUi } from '../lib/store';

const KIND_NAMES: Record<PendingOperation['kind'], string> = {
  customSlot: 'Schreiben',
  fsSlot: 'Schreiben',
  restore: 'Wiederherstellen',
  bluetooth: 'Übertragen',
};

/** After a pulled cable or a crash: the write that never finished, and the backup taken right before it. */
export function RecoveryDialog() {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const writing = useUi((state) => state.writing);
  const camera = useCamera();
  const pending = usePending(Boolean(camera.data));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const operation = pending.data?.[0];
  const open = operation !== undefined && writing === undefined;

  const refresh = async (): Promise<void> => {
    await client.invalidateQueries({ queryKey: KEYS.camera });
    await client.invalidateQueries({ queryKey: KEYS.backups });
  };
  const recover = async (target: PendingOperation): Promise<void> => {
    setBusy(true);
    setError(undefined);
    const reply = await attempt('camera.recover', { operationId: target.id });
    setBusy(false);
    if (!reply.ok) {
      setError(reply.error.message);
      return;
    }
    toast('Backup zurückgespielt und geprüft', 'good');
    await refresh();
  };
  const dismiss = async (target: PendingOperation): Promise<void> => {
    const reply = await attempt('camera.dismiss', { operationId: target.id });
    if (!reply.ok) {
      setError(reply.error.message);
      return;
    }
    await refresh();
  };

  return (
    <Sheet
      open={open}
      onClose={() => undefined}
      dismissable={false}
      title="Unvollständiger Vorgang"
      width={600}
      footer={
        operation && (
          <>
            <Button tone="quiet" disabled={busy} onClick={() => void dismiss(operation)}>
              Kamera so lassen
            </Button>
            <Button tone="primary" disabled={busy} onClick={() => void recover(operation)}>
              {busy ? 'Spiele zurück …' : 'Backup zurückspielen'}
            </Button>
          </>
        )
      }
    >
      {operation && (
        <div className="flex flex-col gap-4 text-base">
          <p className="text-plain">
            {KIND_NAMES[operation.kind]} von {operation.target} wurde am {formatDateTime(operation.startedAt)}{' '}
            unterbrochen. Die Kamera kann halb geschrieben sein.
          </p>
          <p className="text-dim">
            Unmittelbar davor wurde die ganze Kamera gesichert. Dieses Backup zurückspielen?
          </p>
          {error && <Note tone="warn">{error}</Note>}
        </div>
      )}
    </Sheet>
  );
}
