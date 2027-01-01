import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SettingsPath } from '@frs/domain';
import type { AppError, WritePlanView, WriteStep } from '../../shared/api';
import { say, type Strings } from '../../shared/i18n';
import { Compare } from '../components/Compare';
import { Note, Outcome, Steps, Waiting, type StepState } from '../components/Flow';
import { Icon } from '../components/icons';
import { SampleSwitch } from '../components/SampleSwitch';
import { Button, Crossfade, Sheet } from '../components/ui';
import { attempt, useEvent } from '../lib/api';
import { formatSetting } from '../lib/format';
import { useStrings } from '../lib/language';
import { KEYS, useCamera } from '../lib/queries';
import { nameOf } from '../lib/places';
import { useUi } from '../lib/store';

type RunStep = Exclude<WriteStep, 'done' | 'waiting'>;

type Phase =
  | { kind: 'preparing' }
  | { kind: 'review'; plan: WritePlanView }
  | { kind: 'running'; plan: WritePlanView; step: RunStep; waiting: boolean }
  | { kind: 'done'; plan: WritePlanView; nameLost: boolean }
  | { kind: 'failed'; error: AppError; plan?: WritePlanView; at: number };

const STEPS = ['compare', 'backup', 'write', 'verify'] as const;
const RUN_INDEX: Record<RunStep, number> = { backup: 1, write: 2, verify: 3 };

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

/** The failures that have a title of their own. */
function failureTitle(kind: AppError['kind'], { write }: Strings): string {
  const titles: Partial<Record<AppError['kind'], string>> = write.failures;
  return titles[kind] ?? write.failed;
}

/**
 * The write flow, always the same: compare, then (after one deliberate click) back up, write, read back. The sheet
 * keeps one layout through all of it, so nothing jumps: the steps on top, the photo split into now and after, and
 * below it what changes, then what happened. It cannot be closed while the camera is being written.
 */
export function WriteSheet() {
  const t = useStrings();
  const words = t.write;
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
    setPhase((current) => {
      if (current.kind !== 'running' || current.plan.id !== event.planId || event.step === 'done')
        return current;
      // The camera is busy: the step stays the one it is held up in.
      return event.step === 'waiting'
        ? { ...current, waiting: true }
        : { ...current, step: event.step, waiting: false };
    });
  }, []);
  useEvent('write.step', onStep);

  const execute = async (plan: WritePlanView): Promise<void> => {
    setPhase({ kind: 'running', plan, step: 'backup', waiting: false });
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
  const title = plan ? words.title(plan.recipeName, plan.label) : words.titleOpen(target);
  const place = target.startsWith('FS') ? t.slots.dial : t.slots.customOne;
  const model = camera.data?.model;
  const subtitle = !overUsb ? words.placeBluetooth(place) : model ? words.placeOn(place, model) : place;
  const nothingToDo = plan?.changes.length === 0 && !plan.nameChanges && !plan.turnsOn && !plan.empty;

  const status =
    phase.kind === 'review' && !nothingToDo
      ? words.backupFirst
      : phase.kind === 'running'
        ? overUsb
          ? words.keepCable
          : words.keepOn
        : phase.kind === 'done'
          ? words.backupAt(nameOf('backups', t))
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
                {t.common.cancel}
              </Button>
              <Button tone="primary" onClick={() => void execute(phase.plan)}>
                {words.start(phase.plan.label)}
              </Button>
            </>
          )}
          {phase.kind === 'running' && <Button disabled>{t.common.transferring}</Button>}
          {(phase.kind === 'done' ||
            phase.kind === 'failed' ||
            phase.kind === 'preparing' ||
            nothingToDo) && (
            <Button tone={phase.kind === 'done' ? 'primary' : 'plain'} onClick={close}>
              {phase.kind === 'done'
                ? t.common.done
                : phase.kind === 'preparing'
                  ? t.common.cancel
                  : t.common.close}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-7">
        <Steps labels={STEPS.map((step) => words.steps[step])} states={stepStates(phase)} />

        <div className="flex flex-col gap-3">
          {plan ? (
            <Compare
              before={plan.currentSettings}
              after={plan.target}
              finished={phase.kind === 'done'}
              label={words.compareLabel(plan.label)}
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
                  <span className="text-faint">{words.now} </span>
                  {t.values.films[plan.currentSettings.filmSimulation]}
                </>
              )}
            </span>
            <SampleSwitch />
            <span className="truncate text-right text-chalk">
              {plan && (
                <>
                  <span className="text-faint">{words.after} </span>
                  {t.values.films[plan.target.filmSimulation]}
                </>
              )}
            </span>
          </div>
        </div>

        <Crossfade id={phase.kind === 'running' ? 'review' : phase.kind}>
          {phase.kind === 'preparing' && <Waiting>{words.reading(target)}</Waiting>}

          {(phase.kind === 'review' || phase.kind === 'running') && (
            <Review
              plan={phase.plan}
              unverifiedFirmware={camera.data?.unverifiedFirmware === true}
              nothingToDo={nothingToDo}
              running={phase.kind === 'running' ? phase.step : undefined}
              waiting={phase.kind === 'running' && phase.waiting}
            />
          )}

          {phase.kind === 'done' && (
            <Outcome tone="good" title={words.done(phase.plan.recipeName, phase.plan.label)}>
              {words.doneText(phase.plan.label)}
              {phase.nameLost && ` ${words.nameLost}`}
            </Outcome>
          )}

          {phase.kind === 'failed' && (
            <Outcome tone="bad" title={failureTitle(phase.error.kind, t)}>
              {say(phase.error.message, t)}
              {(phase.error.kind === 'ROLLBACK_FAILED' || phase.error.kind === 'DISCONNECTED') && (
                <span className="mt-1.5 block">{words.backupSafe}</span>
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
  waiting,
}: {
  plan: WritePlanView;
  unverifiedFirmware: boolean;
  nothingToDo: boolean;
  running?: RunStep;
  waiting: boolean;
}) {
  const t = useStrings();
  const words = t.write;
  const named = (paths: readonly SettingsPath[]): string =>
    paths.map((path) => t.values.settings[path]).join(', ');
  const count = plan.changes.length + (plan.nameChanges ? 1 : 0) + (plan.turnsOn ? 1 : 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-md font-medium text-chalk">
          {nothingToDo ? words.same(plan.label) : words.changes(count)}
        </h3>
        {running && <Waiting>{waiting ? t.bluetooth.waitingTitle : words.running[running]}</Waiting>}
      </div>
      {waiting && <Note tone="warn">{t.bluetooth.waitingText}</Note>}

      {nothingToDo ? (
        <p className="text-base text-dim">{words.nothing}</p>
      ) : (
        <dl className={`grid grid-cols-2 gap-x-12 transition-opacity ${running ? 'opacity-50' : ''}`}>
          {plan.nameChanges && (
            <Change wide label={words.name} before={plan.currentName ?? '–'} after={plan.cameraName} />
          )}
          {plan.turnsOn && <Change label={words.fsRecipe} before={t.common.off} after={t.common.on} />}
          {plan.changes.map((change) => (
            <Change
              key={change.path}
              wide={change.path === 'filmSimulation'}
              label={t.values.settings[change.path]}
              before={plan.empty ? '–' : formatSetting(change.path, change.before, t)}
              after={formatSetting(change.path, change.after, t)}
            />
          ))}
        </dl>
      )}

      {(plan.empty || plan.kept.length > 0 || plan.unsupported.length > 0 || unverifiedFirmware) && (
        <div className="flex flex-col gap-3 pt-1">
          {plan.empty && <Note>{words.empty(plan.label)}</Note>}
          {plan.kept.length > 0 && <Note>{words.kept(named(plan.kept))}</Note>}
          {plan.unsupported.length > 0 && <Note>{words.unsupported(named(plan.unsupported))}</Note>}
          {unverifiedFirmware && <Note tone="warn">{words.unverifiedFirmware}</Note>}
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
  const { becomes } = useStrings().common;
  return (
    <div className={`flex min-w-0 items-center gap-3 py-1.5 text-base ${wide ? 'col-span-2' : ''}`}>
      <dt className="min-w-0 flex-1 truncate text-plain">{label}</dt>
      <dd className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        <span className="text-faint">{before}</span>
        <span className="sr-only">{becomes}</span>
        <Icon name="next" size={13} className="text-faint" />
        <span className="text-chalk">{after}</span>
      </dd>
    </div>
  );
}
