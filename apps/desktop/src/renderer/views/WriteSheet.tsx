import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FILM_NAMES, SETTING_NAMES } from '@frs/domain';
import type { AppError, WritePlanView, WriteStep } from '../../shared/api';
import { Compare } from '../components/Compare';
import { Note, Outcome, Steps, Waiting, type StepState } from '../components/Flow';
import { Icon } from '../components/icons';
import { SampleSwitch } from '../components/SampleSwitch';
import { Button, Crossfade, Sheet } from '../components/ui';
import { attempt, useEvent } from '../lib/api';
import { formatSetting } from '../lib/format';
import { KEYS, useCamera } from '../lib/queries';
import { nameOf } from '../lib/places';
import { useUi } from '../lib/store';

type Phase =
  | { kind: 'preparing' }
  | { kind: 'review'; plan: WritePlanView }
  | { kind: 'running'; plan: WritePlanView; step: Exclude<WriteStep, 'done'> }
  | { kind: 'done'; plan: WritePlanView; nameLost: boolean }
  | { kind: 'failed'; error: AppError; plan?: WritePlanView; at: number };

const STEPS = ['Vergleichen', 'Sichern', 'Übertragen', 'Prüfen'] as const;
const RUN_INDEX: Record<Exclude<WriteStep, 'done'>, number> = { backup: 1, write: 2, verify: 3 };

function stepStates(phase: Phase): StepState[] {
  const states = (active: number): StepState[] =>
    STEPS.map((_, index) => (index < active ? 'done' : index === active ? 'active' : 'waiting'));
  switch (phase.kind) {
    case 'preparing':
      return states(0);
    case 'review':
      return STEPS.map((_, index) => (index === 0 ? 'done' : 'waiting'));
    case 'running':
      return states(RUN_INDEX[phase.step]);
    case 'done':
      return STEPS.map(() => 'done');
    case 'failed':
      return STEPS.map((_, index) => (index < phase.at ? 'done' : index === phase.at ? 'failed' : 'waiting'));
  }
}

const RUNNING_TEXT: Record<Exclude<WriteStep, 'done'>, string> = {
  backup: 'Sichere die komplette Kamera …',
  write: 'Schreibe in die Kamera …',
  verify: 'Lese zurück und vergleiche …',
};

const FAILURE_TITLES: Partial<Record<AppError['kind'], string>> = {
  VERIFY_FAILED_ROLLED_BACK: 'Nicht übernommen, der alte Stand ist zurück',
  ROLLBACK_FAILED: 'Der Rückbau ist nicht gelungen',
  DISCONNECTED: 'Die Verbindung ist abgerissen',
  STALE_PLAN: 'Die Kamera hat sich inzwischen geändert',
  UNVERIFIED: 'Übertragen, aber nicht geprüft',
  OPERATION_PENDING: 'Ein früherer Vorgang ist noch offen',
};

/**
 * The write flow, always the same: compare, then (after one deliberate click) back up, write, read back. The sheet
 * keeps one layout through all of it, so nothing jumps: the steps on top, the photo split into now and after, and
 * below it what changes, then what happened. It cannot be closed while the camera is being written.
 */
export function WriteSheet() {
  const client = useQueryClient();
  const writing = useUi((state) => state.writing);
  const endWrite = useUi((state) => state.endWrite);
  const camera = useCamera();
  const [phase, setPhase] = useState<Phase>({ kind: 'preparing' });
  const requested = useRef<typeof writing>(undefined);
  const overUsb = writing?.way !== 'bluetooth';

  useEffect(() => {
    if (!writing || requested.current === writing) return;
    requested.current = writing;
    setPhase({ kind: 'preparing' });
    const { target, recipeId, way } = writing;
    void attempt(way === 'usb' ? 'camera.prepare' : 'bluetooth.prepare', { target, recipeId }).then(
      (reply) => {
        if (useUi.getState().writing !== writing) return;
        setPhase(
          reply.ok ? { kind: 'review', plan: reply.value } : { kind: 'failed', error: reply.error, at: 0 },
        );
      },
    );
  }, [writing]);

  const onStep = useCallback((event: { planId: string; step: WriteStep }) => {
    setPhase((current) =>
      current.kind === 'running' && current.plan.id === event.planId && event.step !== 'done'
        ? { ...current, step: event.step }
        : current,
    );
  }, []);
  useEvent('write.step', onStep);

  const execute = async (plan: WritePlanView): Promise<void> => {
    setPhase({ kind: 'running', plan, step: 'backup' });
    const reply = await attempt(overUsb ? 'camera.execute' : 'bluetooth.execute', { planId: plan.id });
    await client.invalidateQueries({ queryKey: overUsb ? KEYS.camera : KEYS.bluetooth });
    await client.invalidateQueries({ queryKey: KEYS.backups });
    if (reply.ok) {
      setPhase({ kind: 'done', plan, nameLost: reply.value.nameLost === true });
    } else {
      setPhase((current) => ({
        kind: 'failed',
        error: reply.error,
        plan,
        at: current.kind === 'running' ? RUN_INDEX[current.step] : 1,
      }));
    }
  };

  const close = (): void => {
    if (phase.kind === 'running') return;
    requested.current = undefined;
    endWrite();
  };

  const plan = 'plan' in phase ? phase.plan : undefined;
  const target = plan?.label ?? writing?.target ?? '';
  const title = plan
    ? `${plan.recipeName} nach ${plan.label} übertragen`
    : `Rezept nach ${target} übertragen`;
  const place = target.startsWith('FS') ? 'Filmsimulations-Rad' : 'Eigene Einstellung';
  const model = camera.data?.model;
  const subtitle = !overUsb ? `${place}, über Bluetooth` : model ? `${place} der Fujifilm ${model}` : place;
  const nothingToDo = plan?.changes.length === 0 && !plan.nameChanges && !plan.turnsOn;

  const status =
    phase.kind === 'review' && !nothingToDo
      ? 'Vorher wird die ganze Kamera gesichert.'
      : phase.kind === 'running'
        ? overUsb
          ? 'Kabel stecken lassen und die Kamera nicht bedienen.'
          : 'Kamera eingeschaltet lassen und nicht bedienen.'
        : phase.kind === 'done'
          ? `Das Backup von vorher liegt unter „${nameOf('backups')}“.`
          : undefined;

  return (
    <Sheet
      open={writing !== undefined}
      onClose={close}
      title={title}
      subtitle={subtitle}
      width={760}
      dismissable={phase.kind !== 'running'}
      status={status}
      footer={
        <>
          {phase.kind === 'review' && !nothingToDo && (
            <>
              <Button tone="quiet" onClick={close}>
                Abbrechen
              </Button>
              <Button tone="primary" onClick={() => void execute(phase.plan)}>
                Nach {phase.plan.label} übertragen
              </Button>
            </>
          )}
          {phase.kind === 'running' && <Button disabled>Überträgt …</Button>}
          {(phase.kind === 'done' ||
            phase.kind === 'failed' ||
            phase.kind === 'preparing' ||
            nothingToDo) && (
            <Button tone={phase.kind === 'done' ? 'primary' : 'plain'} onClick={close}>
              {phase.kind === 'done' ? 'Fertig' : phase.kind === 'preparing' ? 'Abbrechen' : 'Schließen'}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-7">
        <Steps labels={STEPS} states={stepStates(phase)} />

        <div className="flex flex-col gap-3">
          {plan ? (
            <Compare
              before={plan.currentSettings}
              after={plan.target}
              finished={phase.kind === 'done'}
              label={`Vergleich ${plan.label}: jetzt und danach`}
              className="h-[clamp(130px,calc(100vh-540px),380px)] w-full"
            />
          ) : (
            <div
              className={`photo h-[clamp(130px,calc(100vh-540px),380px)] w-full bg-raised ${phase.kind === 'preparing' ? 'animate-breathe' : ''}`}
            />
          )}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-6 text-base">
            <span className="truncate text-dim">
              {plan && (
                <>
                  <span className="text-faint">Jetzt </span>
                  {FILM_NAMES[plan.currentSettings.filmSimulation]}
                </>
              )}
            </span>
            <SampleSwitch />
            <span className="truncate text-right text-chalk">
              {plan && (
                <>
                  <span className="text-faint">Danach </span>
                  {FILM_NAMES[plan.target.filmSimulation]}
                </>
              )}
            </span>
          </div>
        </div>

        <Crossfade id={phase.kind === 'running' ? 'review' : phase.kind}>
          {phase.kind === 'preparing' && <Waiting>Lese {target} und vergleiche mit dem Rezept …</Waiting>}

          {(phase.kind === 'review' || phase.kind === 'running') && (
            <Review
              plan={phase.plan}
              unverifiedFirmware={camera.data?.unverifiedFirmware === true}
              nothingToDo={nothingToDo}
              running={phase.kind === 'running' ? phase.step : undefined}
            />
          )}

          {phase.kind === 'done' && (
            <Outcome tone="good" title={`${phase.plan.recipeName} ist jetzt in ${phase.plan.label}`}>
              Zurückgelesen und verglichen: alles wie geplant. Die Kamera hat das Rezept ab sofort unter{' '}
              {phase.plan.label}.{phase.nameLost && ' Nur seinen Namen behält sie nicht.'}
            </Outcome>
          )}

          {phase.kind === 'failed' && (
            <Outcome tone="bad" title={FAILURE_TITLES[phase.error.kind] ?? 'Nicht übertragen'}>
              {phase.error.message}
              {(phase.error.kind === 'ROLLBACK_FAILED' || phase.error.kind === 'DISCONNECTED') && (
                <span className="mt-1.5 block">
                  Das Backup ist gesichert. Beim nächsten Verbinden bietet die App an, es zurückzuspielen.
                </span>
              )}
            </Outcome>
          )}
        </Crossfade>
      </div>
    </Sheet>
  );
}

function Review({
  plan,
  unverifiedFirmware,
  nothingToDo,
  running,
}: {
  plan: WritePlanView;
  unverifiedFirmware: boolean;
  nothingToDo: boolean;
  running?: Exclude<WriteStep, 'done'>;
}) {
  const count = plan.changes.length + (plan.nameChanges ? 1 : 0) + (plan.turnsOn ? 1 : 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-md font-medium text-chalk">
          {nothingToDo
            ? `${plan.label} enthält dieses Rezept schon`
            : count === 1
              ? 'Eine Einstellung ändert sich'
              : `${count} Einstellungen ändern sich`}
        </h3>
        {running && <Waiting>{RUNNING_TEXT[running]}</Waiting>}
      </div>

      {nothingToDo ? (
        <p className="text-base text-dim">Es gibt nichts zu schreiben.</p>
      ) : (
        <dl className={`grid grid-cols-2 gap-x-12 transition-opacity ${running ? 'opacity-50' : ''}`}>
          {plan.nameChanges && (
            <Change wide label="Name" before={plan.currentName ?? '–'} after={plan.cameraName} />
          )}
          {plan.turnsOn && <Change label="FS-Rezept" before="Aus" after="An" />}
          {plan.changes.map((change) => (
            <Change
              key={change.path}
              wide={change.path === 'filmSimulation'}
              label={SETTING_NAMES[change.path]}
              before={formatSetting(change.path, change.before)}
              after={formatSetting(change.path, change.after)}
            />
          ))}
        </dl>
      )}

      {(plan.kept.length > 0 || plan.unsupported.length > 0 || unverifiedFirmware) && (
        <div className="flex flex-col gap-3 pt-1">
          {plan.kept.length > 0 && (
            <Note>
              Bleiben wie auf der Kamera: {plan.kept.map((path) => SETTING_NAMES[path]).join(', ')}. Wo sie im
              FS-Slot liegen, ist noch nicht bestätigt; darum fasst die App sie nicht an. Am besten an der
              Kamera einstellen.
            </Note>
          )}
          {plan.unsupported.length > 0 && (
            <Note>
              Kann ein FS-Slot nicht speichern:{' '}
              {plan.unsupported.map((path) => SETTING_NAMES[path]).join(', ')}. Für das ganze Rezept einen
              C-Slot nehmen.
            </Note>
          )}
          {unverifiedFirmware && (
            <Note tone="warn">
              Ungeprüfte Firmware. Backup, Rücklesen und automatischer Rückbau laufen wie immer, aber das
              Schreiben ist auf dieser Version nicht erprobt.
            </Note>
          )}
        </div>
      )}
    </div>
  );
}

/** One changed setting: its name, then the old value and the new one. A `wide` one has long values and a row of its own. */
function Change({
  label,
  before,
  after,
  wide = false,
}: {
  label: string;
  before: string;
  after: string;
  wide?: boolean;
}) {
  return (
    <div className={`flex min-w-0 items-center gap-3 py-1.5 text-base ${wide ? 'col-span-2' : ''}`}>
      <dt className="min-w-0 flex-1 truncate text-plain">{label}</dt>
      <dd className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        <span className="text-faint">{before}</span>
        <span className="sr-only">wird</span>
        <Icon name="next" size={13} className="text-faint" />
        <span className="text-chalk">{after}</span>
      </dd>
    </div>
  );
}
