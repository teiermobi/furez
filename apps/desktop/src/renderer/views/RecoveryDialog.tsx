import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PendingOperation } from '@frs/application';
import type { AppError } from '../../shared/api';
import { say } from '../../shared/i18n';
import { Note } from '../components/Flow';
import { Button, Sheet } from '../components/ui';
import { attempt } from '../lib/api';
import { formatDateTime, formatTarget } from '../lib/format';
import { strings, useStrings } from '../lib/language';
import { KEYS, useCamera, usePending } from '../lib/queries';
import { useUi } from '../lib/store';

/** After a pulled cable or a crash: the write that never finished, and the backup taken right before it. */
export function RecoveryDialog() {
  const t = useStrings();
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const writing = useUi((state) => state.writing);
  const camera = useCamera();
  const pending = usePending(Boolean(camera.data));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError>();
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
      setError(reply.error);
      return;
    }
    toast(strings().recovery.done, 'good');
    await refresh();
  };
  const dismiss = async (target: PendingOperation): Promise<void> => {
    const reply = await attempt('camera.dismiss', { operationId: target.id });
    if (!reply.ok) {
      setError(reply.error);
      return;
    }
    await refresh();
  };

  return (
    <Sheet
      open={open}
      onClose={() => undefined}
      dismissable={false}
      title={t.recovery.title}
      width={600}
      footer={
        operation && (
          <>
            <Button tone="quiet" disabled={busy} onClick={() => void dismiss(operation)}>
              {t.recovery.leave}
            </Button>
            <Button tone="primary" disabled={busy} onClick={() => void recover(operation)}>
              {busy ? t.recovery.puttingBack : t.recovery.putBack}
            </Button>
          </>
        )
      }
    >
      {operation && (
        <div className="flex flex-col gap-4 text-base">
          <p className="text-plain">
            {t.recovery.interrupted[operation.kind](
              formatTarget(operation.target, t),
              formatDateTime(operation.startedAt, t),
            )}
          </p>
          <p className="text-dim">{t.recovery.question}</p>
          {error && <Note tone="warn">{say(error.message, t)}</Note>}
        </div>
      )}
    </Sheet>
  );
}
