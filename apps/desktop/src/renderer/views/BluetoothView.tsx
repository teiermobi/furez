import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BluetoothFinding, PendingOperation } from '@frs/application';
import { INTERFACE_FOR, type AppError, type BluetoothStatus, type BluetoothStep } from '../../shared/api';
import { say } from '../../shared/i18n';
import { Note, statesAt, Steps } from '../components/Flow';
import { Marked } from '../components/Marked';
import { ReadAgain, Reading, SlotDetail, SlotHeader, SlotsLayout } from '../components/SlotParts';
import { Button, Crossfade, Toolbar } from '../components/ui';
import { attempt, call, errorText, useEvent } from '../lib/api';
import { formatDateTime, formatTarget } from '../lib/format';
import { strings, useStrings } from '../lib/language';
import { KEYS, useCamera, useRecipes } from '../lib/queries';
import { slotContents } from '../lib/slots';
import { nameOf } from '../lib/places';
import { useUi } from '../lib/store';

/*
 * Recipes without a cable. The first time is a short way of four steps: pair, send the settings back unchanged,
 * switch the camera off and on, compare. Only then can a recipe be written, and the view is just the camera's slots.
 * From then on the camera is known: opening the view connects it.
 * Labels are the ones of the X-E5 since firmware 1.10 (German supplement to the manual, page 255).
 */

const POLL_MS = 1500;

/** The camera is off or out of reach: now a search is worth it. */
const AWAY: ReadonlySet<AppError['kind']> = new Set(['NO_CAMERA', 'DISCONNECTED', 'TIMEOUT']);

type RunStep = Exclude<BluetoothStep, 'waiting'>;
type Work = 'scan' | 'connect' | 'trial' | 'compare' | 'recover';

/** Which page the state of things calls for. */
type Page =
  | 'photos'
  | 'power'
  | 'backupFirst'
  | 'connect'
  | 'switchOn'
  | 'running'
  | 'pending'
  | 'trial'
  | 'switchOff'
  | 'compare'
  | 'ready';

const WAY_INDEX: Partial<Record<Page, number>> = {
  backupFirst: 0,
  connect: 0,
  trial: 1,
  switchOff: 2,
  switchOn: 2,
  compare: 2,
};

function pageOf(status: BluetoothStatus, hasUsbBackup: boolean, work: Work | undefined): Page {
  if (status.photos) return 'photos';
  if (status.busy && work === undefined) return 'running';
  if (status.power !== 'on') return 'power';
  if (!status.camera) {
    if (!status.reconnected) return 'switchOn';
    return hasUsbBackup ? 'connect' : 'backupFirst';
  }
  if (status.pending) return 'pending';
  if (status.stage === 'confirmed') return 'ready';
  if (status.stage === 'returned') return status.reconnected ? 'compare' : 'switchOff';
  return 'trial';
}

export function BluetoothView() {
  const t = useStrings();
  const words = t.bluetooth;
  const client = useQueryClient();
  const go = useUi((state) => state.go);
  const toast = useUi((state) => state.toast);
  const writing = useUi((state) => state.writing);
  const [work, setWork] = useState<Work>();
  const [step, setStep] = useState<RunStep>('backup');
  /** The camera is busy, and the app goes on asking it. */
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<AppError>();
  const [found, setFound] = useState<BluetoothFinding[]>();
  /** Another camera than the known one is to be paired. */
  const [another, setAnother] = useState(false);
  const cabled = Boolean(useCamera().data);
  const backups = useQuery({ queryKey: KEYS.backups, queryFn: () => call('camera.backups') });
  const status = useQuery({
    queryKey: KEYS.bluetooth,
    queryFn: () => call('bluetooth.status'),
    // Not while something runs: the page belongs to it until it is through.
    refetchInterval: work !== undefined || writing ? false : POLL_MS,
  });

  const onStep = useCallback((event: { step: BluetoothStep }) => {
    setWaiting(event.step === 'waiting');
    if (event.step !== 'waiting') setStep(event.step);
  }, []);
  useEvent('bluetooth.step', onStep);

  /** Runs one thing after another; the page changes when all of it is through. */
  const run = async (first: Work, action: () => Promise<AppError | undefined>): Promise<void> => {
    setWork(first);
    setStep('backup');
    setWaiting(false);
    setError(undefined);
    const failure = await action();
    await client.invalidateQueries({ queryKey: KEYS.bluetooth, exact: true });
    await client.invalidateQueries({ queryKey: KEYS.backups });
    setError(failure);
    setWork(undefined);
  };

  const compare = async (): Promise<AppError | undefined> => {
    setWork('compare');
    const reply = await attempt('bluetooth.confirm');
    if (!reply.ok) return reply.error;
    toast(strings().bluetooth.ready, 'good');
    return undefined;
  };
  const connectTo = async (id: string): Promise<AppError | undefined> => {
    setWork('connect');
    const reply = await attempt('bluetooth.connect', { id });
    if (!reply.ok) return reply.error;
    setFound(undefined);
    // Whoever came here to bring a new version to the camera goes on with that.
    if (useUi.getState().update === 'bringing') useUi.getState().go('interface');
    // The camera may have been changed by hand since the last time.
    client.removeQueries({ queryKey: KEYS.bluetoothSlots });
    if (reply.value !== 'returned') return undefined;
    // Only when the camera was really off in between; otherwise the page asks for it.
    const now = await attempt('bluetooth.status');
    return now.ok && now.value.reconnected ? compare() : undefined;
  };
  const find = async (called?: string): Promise<AppError | undefined> => {
    setWork('scan');
    setFound(undefined);
    const reply = await attempt('bluetooth.scan');
    if (!reply.ok) return reply.error;
    // A search also names the known camera when it has not heard it, without any signal. That one was just called.
    const heard = reply.value.filter(({ id, signal }) => id !== called || signal !== 0);
    const [only] = heard;
    if (only && heard.length === 1) return connectTo(only.id);
    setFound(heard);
    return undefined;
  };
  const search = (): Promise<void> => run('scan', () => find());
  /** In live view a search often does not hear the camera, but it answers within two seconds when it is called. */
  const callKnown = (id: string): Promise<void> =>
    run('connect', async () => {
      const failure = await connectTo(id);
      return failure && AWAY.has(failure.kind) ? find(id) : failure;
    });
  const connect = (id: string): Promise<void> => run('connect', () => connectTo(id));
  const tryOut = (): Promise<void> =>
    run('trial', async () => {
      const reply = await attempt('bluetooth.tryOut');
      return reply.ok ? undefined : reply.error;
    });
  const recover = (operation: PendingOperation): Promise<void> =>
    run('recover', async () => {
      const reply = await attempt('bluetooth.recover', { operationId: operation.id });
      if (reply.ok) toast(strings().recovery.done, 'good');
      return reply.ok ? undefined : reply.error;
    });
  const dismiss = (operation: PendingOperation): Promise<void> =>
    run('recover', async () => {
      const reply = await attempt('bluetooth.dismiss', { operationId: operation.id });
      return reply.ok ? undefined : reply.error;
    });
  const disconnectPhotos = async (): Promise<void> => {
    await attempt('wireless.close');
    await client.invalidateQueries({ queryKey: KEYS.bluetooth, exact: true });
  };
  const disconnect = async (): Promise<void> => {
    setError(undefined);
    await attempt('bluetooth.disconnect');
    await client.invalidateQueries({ queryKey: KEYS.bluetooth, exact: true });
  };

  const known = another ? null : (status.data?.known ?? null);
  const hasUsbBackup = backups.data?.some((entry) => entry.transport !== 'bluetooth') ?? true;
  const page = status.data && pageOf(status.data, hasUsbBackup, work);
  const at = page && !(page === 'connect' && known) ? WAY_INDEX[page] : undefined;
  const { connect: first, trial, offOn, ready } = words.steps;
  const way = [first, trial, offOn, ready];
  const cable = cabled ? (
    <Note tone="warn">{words.cable}</Note>
  ) : (
    waiting && <Note tone="warn">{words.waitingText}</Note>
  );
  // Whoever opens this view wants to the camera: the known one is called at once, and only once.
  const isCalled = useRef(false);
  useEffect(() => {
    if (page === undefined || status.isFetching || backups.isPending || isCalled.current) return;
    isCalled.current = true;
    if (page !== 'connect' || !known || cabled || status.data?.pending) return;
    queueMicrotask(() => void callKnown(known));
  });

  // The note about the cable already says it.
  const told = cabled && error?.kind === 'CAMERA_BUSY';
  const failure = error && !told && work === undefined && <Note tone="warn">{say(error.message, t)}</Note>;

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={t.camera.bluetooth} line={words.line}>
        {page === 'ready' && <ReadButton />}
        {/* Not while the camera has to switch itself off: letting go here would look the same. */}
        {status.data?.camera && page !== 'switchOff' && page !== 'photos' && (
          <Button tone="quiet" disabled={work !== undefined} onClick={() => void disconnect()}>
            {words.disconnect}
          </Button>
        )}
        <Button
          tone="quiet"
          disabled={work !== undefined}
          onClick={() => {
            go('camera');
          }}
        >
          {t.common.back}
        </Button>
      </Toolbar>
      {page === 'ready' && status.data?.camera ? (
        <Slots paused={writing !== undefined} cable={cable} />
      ) : (
        <div className="scroll-area min-h-0 flex-1">
          <Crossfade id={page ?? 'reading'}>
            <div className="flex max-w-[880px] flex-col gap-11 page pt-4 pb-14">
              {at !== undefined && <Steps labels={way} states={statesAt(way.length, at)} />}

              {status.isError && <Note tone="warn">{errorText(status.error)}</Note>}

              {page === 'power' && status.data && <Power power={status.data.power} />}

              {page === 'photos' && (
                <Part
                  title={words.photosTitle}
                  action={
                    <Button tone="primary" onClick={() => void disconnectPhotos()}>
                      {words.disconnect}
                    </Button>
                  }
                >
                  {words.photosText}
                </Part>
              )}

              {page === 'running' && <Part title={words.runningTitle}>{t.write.keepOn}</Part>}

              {page === 'backupFirst' && (
                <Part
                  title={words.backupTitle}
                  action={
                    <Button
                      tone="primary"
                      onClick={() => {
                        go('camera');
                      }}
                    >
                      {t.slots.goTo(nameOf('camera', t))}
                    </Button>
                  }
                >
                  {words.backupText}
                </Part>
              )}

              {(page === 'connect' || page === 'switchOn') &&
                (work === 'connect' || work === 'compare' ? (
                  <Connecting
                    waiting={waiting}
                    comparing={work === 'compare'}
                    paired={page === 'switchOn' || known !== null}
                  />
                ) : (
                  <Part
                    title={page === 'switchOn' ? words.onTitle : words.connectTitle}
                    action={
                      <>
                        <Button
                          tone="primary"
                          disabled={work === 'scan' || cabled}
                          onClick={() => void (known ? callKnown(known) : search())}
                        >
                          {work === 'scan'
                            ? t.common.searching
                            : page === 'switchOn'
                              ? words.onAgain
                              : known
                                ? words.connect
                                : found
                                  ? words.searchAgain
                                  : words.search}
                        </Button>
                        {page === 'connect' && known && (
                          <Button
                            tone="quiet"
                            disabled={work === 'scan'}
                            onClick={() => {
                              setAnother(true);
                              setFound(undefined);
                              setError(undefined);
                            }}
                          >
                            {words.pairAnother}
                          </Button>
                        )}
                      </>
                    }
                    more={
                      <>
                        {failure}
                        {cable}
                        {status.data?.pending && <Interrupted operation={status.data.pending} />}
                        {page === 'connect' && !known && <PairingSteps />}
                        {found && <Found cameras={found} onConnect={(id) => void connect(id)} />}
                      </>
                    }
                  >
                    {page === 'switchOn'
                      ? words.onText
                      : known
                        ? words.knownText
                        : words.connectText(INTERFACE_FOR.model)}
                  </Part>
                ))}

              {page === 'pending' && status.data?.pending && (
                <Part
                  title={t.recovery.title}
                  action={
                    <>
                      <Button
                        tone="primary"
                        disabled={work !== undefined || cabled}
                        onClick={() => status.data.pending && void recover(status.data.pending)}
                      >
                        {work === 'recover' ? t.recovery.puttingBack : t.recovery.putBack}
                      </Button>
                      <Button
                        tone="quiet"
                        disabled={work !== undefined}
                        onClick={() => status.data.pending && void dismiss(status.data.pending)}
                      >
                        {t.recovery.leave}
                      </Button>
                    </>
                  }
                  more={
                    <>
                      {failure}
                      {cable}
                    </>
                  }
                >
                  {words.pendingText(
                    formatTarget(status.data.pending.target, t),
                    formatDateTime(status.data.pending.startedAt, t),
                  )}
                </Part>
              )}

              {page === 'trial' && (
                <Part
                  title={words.trialTitle}
                  action={
                    <Button
                      tone="primary"
                      disabled={work !== undefined || cabled}
                      onClick={() => void tryOut()}
                    >
                      {work === 'trial' ? words.trialRunning : words.trialStart}
                    </Button>
                  }
                  more={
                    <>
                      {work === 'trial' && <Running step={step} />}
                      {failure}
                      {cable}
                    </>
                  }
                >
                  {words.trialText}
                </Part>
              )}

              {page === 'switchOff' && <Part title={words.offTitle}>{words.offText}</Part>}

              {page === 'compare' && (
                <Part
                  title={words.compareTitle}
                  action={
                    <>
                      <Button
                        tone="primary"
                        disabled={work !== undefined || cabled}
                        onClick={() => void run('compare', compare)}
                      >
                        {work === 'compare' ? words.comparing : words.compare}
                      </Button>
                      <Button
                        tone="quiet"
                        disabled={work !== undefined || cabled}
                        onClick={() => void tryOut()}
                      >
                        {work === 'trial' ? words.trialRunning : words.trialAgain}
                      </Button>
                    </>
                  }
                  more={
                    <>
                      {work === 'trial' && <Running step={step} />}
                      {failure}
                      {cable}
                    </>
                  }
                >
                  {words.compareText}
                </Part>
              )}

              {page !== undefined && page !== 'power' && (
                <p className="max-w-[72ch] text-sm text-faint">
                  {words.onlyFor(INTERFACE_FOR.model, INTERFACE_FOR.firmware)}
                </p>
              )}
            </div>
          </Crossfade>
        </div>
      )}
    </div>
  );
}

/** One page: what it is about, one or two sentences, one thing to do. */
function Part({
  title,
  children,
  action,
  more,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  /** Steps and notes between the text and the button. */
  more?: ReactNode;
}) {
  return (
    <section className="flex flex-col items-start gap-8" aria-live="polite">
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-medium text-chalk">{title}</h2>
        <p className="max-w-[60ch] text-md text-dim">{children}</p>
      </div>
      {more}
      {action && <div className="flex gap-3">{action}</div>}
    </section>
  );
}

function Connecting({
  waiting,
  comparing,
  paired,
}: {
  waiting: boolean;
  comparing: boolean;
  paired: boolean;
}) {
  const { bluetooth: words } = useStrings();
  if (waiting) return <Part title={words.waitingTitle}>{words.waitingText}</Part>;
  if (comparing) return <Part title={words.comparing}>{words.comparingText}</Part>;
  if (paired) return <Part title={words.connecting}>{words.connectingText}</Part>;
  return <Part title={words.pairingTitle}>{words.pairingText}</Part>;
}

function PairingSteps() {
  const { pairing } = useStrings().bluetooth;
  return (
    <ol className="flex flex-col gap-4">
      {pairing.map((step, index) => (
        <li key={index} className="flex items-baseline gap-5 text-md">
          <span className="w-3 shrink-0 text-faint">{index + 1}</span>
          <span className="max-w-[60ch] text-dim">
            <Marked text={step} />
          </span>
        </li>
      ))}
    </ol>
  );
}

function Found({ cameras, onConnect }: { cameras: BluetoothFinding[]; onConnect: (id: string) => void }) {
  const t = useStrings();
  const { bluetooth: words } = t;
  if (cameras.length === 0) return <Note>{words.noneFound}</Note>;
  return (
    <ul className="flex w-full max-w-[560px] flex-col gap-2" aria-label={words.found}>
      {cameras.map((camera) => (
        <li key={camera.id} className="flex items-center justify-between">
          <span className="text-md font-medium text-chalk">
            {camera.model.startsWith('Fujifilm') ? say(camera.model, t) : `Fujifilm ${camera.model}`}
          </span>
          <Button
            onClick={() => {
              onConnect(camera.id);
            }}
          >
            {words.connect}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Interrupted({ operation }: { operation: PendingOperation }) {
  const t = useStrings();
  return <Note>{t.bluetooth.pendingNote(formatTarget(operation.target, t))}</Note>;
}

const RUN_INDEX: Record<RunStep, number> = { backup: 0, write: 1, verify: 2 };

function Running({ step }: { step: RunStep }) {
  const { steps, keepOn } = useStrings().write;
  const run = [steps.backup, steps.write, steps.verify];
  return (
    <div className="flex flex-col gap-3">
      <Steps labels={run} states={statesAt(run.length, RUN_INDEX[step])} />
      <p className="text-base text-dim">{keepOn}</p>
    </div>
  );
}

function Power({ power }: { power: BluetoothStatus['power'] }) {
  const { bluetooth: words } = useStrings();
  if (power === 'denied') return <Part title={words.deniedTitle}>{words.deniedText}</Part>;
  if (power === 'unknown') return <Part title={words.startsTitle}>{words.startsText}</Part>;
  if (power === 'off') return <Part title={words.offMacTitle}>{words.offMacText}</Part>;
  return <Part title={words.noneTitle}>{words.noneText}</Part>;
}

function ReadButton() {
  const slots = useQuery({
    queryKey: KEYS.bluetoothSlots,
    queryFn: () => call('bluetooth.slots'),
    enabled: false,
  });
  return <ReadAgain busy={slots.isFetching} onRead={() => void slots.refetch()} />;
}

/** Bluetooth is ready: the camera's slots, as over the cable. */
function Slots({ paused, cable }: { paused: boolean; cable: ReactNode }) {
  const t = useStrings();
  const slot = useUi((state) => state.slot);
  const recipes = useRecipes();
  const slots = useQuery({
    queryKey: KEYS.bluetoothSlots,
    queryFn: () => call('bluetooth.slots'),
    enabled: !paused,
    // Every reading fetches the whole settings file; it is read again after a write and on request.
    staleTime: Infinity,
  });
  const contents = slotContents(
    slots.data
      ? [...slots.data.fs.map((entry) => ({ ...entry, label: entry.slot })), ...slots.data.custom]
      : [],
    recipes.data ?? [],
  );
  const content = contents.get(slot);
  return (
    <SlotsLayout contents={contents} reading={() => slots.isFetching} above={cable}>
      {content ? (
        <SlotDetail slot={slot} content={content} offline={false} way="bluetooth" />
      ) : (
        <SlotHeader slot={slot}>
          {slots.isError && !slots.isFetching ? (
            <>
              <p className="text-base text-warn">{errorText(slots.error)}</p>
              <Button className="w-fit" onClick={() => void slots.refetch()}>
                {t.common.retry}
              </Button>
            </>
          ) : (
            <Reading />
          )}
        </SlotHeader>
      )}
    </SlotsLayout>
  );
}
