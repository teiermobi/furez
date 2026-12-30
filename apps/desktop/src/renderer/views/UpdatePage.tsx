import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { compareVersions } from '@frs/domain';
import type { AppError, Events, UpdateView } from '../../shared/api';
import { say } from '../../shared/i18n';
import { CameraScreen } from '../components/CameraScreen';
import { Note, Outcome, statesAt, Steps, Waiting } from '../components/Flow';
import { Button, Crossfade } from '../components/ui';
import { attempt, call, errorText, useEvent } from '../lib/api';
import { useStrings } from '../lib/language';
import { KEYS } from '../lib/queries';
import { useUi } from '../lib/store';
import { VersionPlace } from '../components/VersionPlace';

/*
 * A new FUREZ for the camera without a card: ask it, send, and then the one press on the camera that nobody can take
 * off the photographer. The page shows what main knows, so it can be left and opened again in the middle.
 * From then on nothing is asked by the clock: a look makes the camera pack all its settings, and it may be writing
 * into its memory just then. The page looks when somebody says so, and when the camera has come back.
 */

/** So often the page looks whether a camera has come. */
const VIEW_POLL_MS = 2000;
/** The first version that takes the next one without a card. */
const FIRST_RECEIVER = '1.2.0';

type Asking = 'update.ask' | 'update.look' | 'update.send' | 'update.choose' | 'update.forget';
type Moment =
  'connect' | 'ask' | 'ready' | 'sending' | 'confirm' | 'writing' | 'written' | 'failed' | 'later';

function momentOf({ way, sending, camera }: UpdateView, asking: Asking | undefined): Moment {
  if (sending || asking === 'update.send') return 'sending';
  switch (camera?.state) {
    case 'offered':
      return 'confirm';
    case 'writing':
    case 'written':
    case 'failed':
    case 'later':
      return camera.state;
    default:
      return way === null ? 'connect' : camera ? 'ready' : 'ask';
  }
}

export function UpdatePage({
  online,
  loading,
  onLoad,
  onCard,
}: {
  /** A public version newer than the one in the app. */
  online: string | null;
  loading: boolean;
  onLoad: () => void;
  onCard: () => void;
}) {
  const t = useStrings();
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const [asking, setAsking] = useState<Asking>();
  const [problem, setProblem] = useState<{ during: Asking; error: AppError }>();
  const status = useQuery({
    queryKey: KEYS.update,
    queryFn: () => call('update.status'),
    refetchInterval: VIEW_POLL_MS,
  });
  const keep = useCallback(
    (view: UpdateView) => {
      client.setQueryData(KEYS.update, view);
    },
    [client],
  );

  const run = useCallback(
    async (channel: Asking): Promise<void> => {
      setAsking(channel);
      setProblem(undefined);
      let reply = await attempt(channel);
      // Switched off and on in the meantime: which version runs now?
      if (channel === 'update.look' && reply.ok && !reply.value.camera) reply = await attempt('update.ask');
      if (!reply.ok) setProblem({ during: channel, error: reply.error });
      else {
        keep(reply.value);
        if (channel === 'update.look' && reply.value.camera?.state === 'offered') toast(t.update.notYet);
      }
      setAsking(undefined);
    },
    [keep, toast, t],
  );

  const view = status.data;
  const moment = view && momentOf(view, asking);
  const way = view?.way;
  const onItsPage = view?.camera !== null && view?.camera?.state !== 'none';
  const before = useRef(way);
  useEffect(() => {
    const back = before.current === null && way !== null && way !== undefined;
    before.current = way;
    if (back && onItsPage) void run('update.look');
  }, [way, onItsPage, run]);

  if (!view || !moment)
    return status.isError ? <p className="page pt-4 text-base text-warn">{errorText(status.error)}</p> : null;

  const at = { connect: 0, ask: 0, ready: 1, sending: 1, written: 4 }[moment as string] ?? 2;
  return (
    <div className="flex max-w-[960px] flex-col gap-10 page pt-4 pb-14">
      <Steps
        labels={[t.update.steps.ask, t.update.steps.send, t.update.steps.confirm, t.update.steps.done]}
        states={statesAt(4, at)}
      />
      <Crossfade id={problem ? 'problem' : moment}>
        {problem ? (
          <Problem {...problem} onRetry={() => void run(problem.during)} onCard={onCard} />
        ) : moment === 'connect' ? (
          <Connect />
        ) : moment === 'ask' ? (
          <Ask asking={asking === 'update.ask'} view={view} onAsk={() => void run('update.ask')} />
        ) : moment === 'ready' ? (
          <Ready
            view={view}
            asking={asking}
            run={(channel) => void run(channel)}
            online={online}
            loading={loading}
            onLoad={onLoad}
          />
        ) : moment === 'sending' ? (
          <Sending />
        ) : (
          <OnTheCamera
            view={view}
            moment={moment}
            asking={asking !== undefined}
            onAgain={() => void run('update.ask')}
            onLook={() => void run('update.look')}
          />
        )}
      </Crossfade>
    </div>
  );
}

function Heading({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <header className="flex flex-col gap-2">
      <h2 className="text-lg font-medium text-chalk">{title}</h2>
      <p className="max-w-[60ch] text-md text-dim">{children}</p>
    </header>
  );
}

function Connect() {
  const t = useStrings();
  const go = useUi((state) => state.go);
  return (
    <div className="flex flex-col gap-6">
      <Heading title={t.update.connect}>{t.update.connectText}</Heading>
      <Button
        className="self-start"
        onClick={() => {
          go('bluetooth');
        }}
      >
        {t.update.overBluetooth}
      </Button>
    </div>
  );
}

function Ask({ view, asking, onAsk }: { view: UpdateView; asking: boolean; onAsk: () => void }) {
  const t = useStrings();
  return (
    <div className="flex flex-col gap-6">
      <Heading title={t.update.askTitle}>{t.update.askText}</Heading>
      {view.way && <p className="text-base text-faint">{t.update.ways[view.way]}</p>}
      {asking ? (
        <WaitingForCamera>{t.update.asking}</WaitingForCamera>
      ) : (
        <Button tone="primary" className="self-start" onClick={onAsk}>
          {t.update.ask}
        </Button>
      )}
    </div>
  );
}

/** Over Bluetooth the camera hands out nothing while a menu is open; then it says what to do. */
function WaitingForCamera({ children }: { children: string }) {
  const t = useStrings();
  const [busy, setBusy] = useState(false);
  const onStep = useCallback(({ step }: Events['bluetooth.step']) => {
    setBusy(step === 'waiting');
  }, []);
  useEvent('bluetooth.step', onStep);
  return <Waiting>{busy ? t.update.busy : children}</Waiting>;
}

function Ready({
  view: { way, offered, camera },
  asking,
  run,
  online,
  loading,
  onLoad,
}: {
  view: UpdateView;
  asking: Asking | undefined;
  run: (channel: Asking) => void;
  online: string | null;
  loading: boolean;
  onLoad: () => void;
}) {
  const t = useStrings();
  const runs = camera?.version ?? '';
  const step = offered ? compareVersions(offered.version, runs) : 0;
  const toLoad = online !== null && !offered?.file && compareVersions(online, runs) > 0 ? online : undefined;
  // A version of the app only ever goes forward; whoever chose a file knows what for.
  const toSend = offered && !toLoad && (step > 0 || offered.file) ? offered : undefined;
  const [title, text] = toLoad
    ? [t.interface.isThere(toLoad), t.update.loadText]
    : toSend
      ? [t.update.ready(toSend.version), t.update.promise]
      : [
          t.update.current(runs),
          offered && step < 0 ? t.update.aheadText(offered.version) : t.update.currentText,
        ];
  return (
    <div className="flex flex-col gap-9">
      <Heading title={title}>{text}</Heading>
      <dl className="flex max-w-[620px] flex-col gap-4">
        <VersionPlace
          label={t.interface.whereCamera}
          value={runs}
          note={way ? t.update.ways[way] : ''}
          current={!toSend && !toLoad}
        />
        {toLoad ? (
          <VersionPlace label={t.interface.newVersion} value={toLoad} note={t.update.notLoaded} current />
        ) : (
          offered && (
            <VersionPlace
              label={offered.file ? t.update.fromFile : t.interface.whereApp}
              value={offered.version}
              note={offered.file ? t.update.fromFileNote : t.update.checked}
              current={toSend !== undefined && step >= 0}
            />
          )
        )}
      </dl>
      {offered?.file && step <= 0 && (
        <Note tone="warn">
          {step === 0 ? t.update.sameFile : t.update.olderFile}{' '}
          {compareVersions(offered.version, FIRST_RECEIVER) < 0 && t.update.noWayBack}
        </Note>
      )}
      {toSend && way && <Note>{t.update.durations[way]}</Note>}
      <div className="flex flex-wrap gap-3">
        {toLoad && (
          <Button tone="primary" disabled={loading} onClick={onLoad}>
            {loading ? t.interface.loading : t.interface.load(toLoad)}
          </Button>
        )}
        {toSend && (
          <Button
            tone="primary"
            disabled={asking !== undefined}
            onClick={() => {
              run('update.send');
            }}
          >
            {t.update.send(toSend.version)}
          </Button>
        )}
        <Button
          tone={toSend || toLoad ? 'quiet' : 'plain'}
          disabled={asking !== undefined || loading}
          onClick={() => {
            run(offered?.file ? 'update.forget' : 'update.choose');
          }}
        >
          {offered?.file ? t.update.forget : t.update.choose}
        </Button>
      </div>
    </div>
  );
}

function Sending() {
  const t = useStrings();
  const [share, setShare] = useState(0);
  const [stopping, setStopping] = useState(false);
  const onProgress = useCallback(({ sent, total }: Events['update.progress']) => {
    setShare(sent / total);
  }, []);
  useEvent('update.progress', onProgress);
  const percent = Math.floor(share * 100);
  return (
    <div className="flex flex-col gap-7">
      <Heading title={t.update.sending(percent)}>{t.update.promise}</Heading>
      <div
        role="progressbar"
        aria-label={t.update.steps.send}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-0.5 w-full max-w-[620px] bg-line"
      >
        <div
          className="h-full bg-accent transition-[width] duration-300"
          style={{ width: `${share * 100}%` }}
        />
      </div>
      <WaitingForCamera>{stopping ? t.update.stopping : t.update.sendingText}</WaitingForCamera>
      <Button
        className="self-start"
        disabled={stopping}
        onClick={() => {
          setStopping(true);
          void attempt('update.stop');
        }}
      >
        {t.update.stop}
      </Button>
    </div>
  );
}

/** Everything is in the camera; from here on it is the camera's turn. */
function OnTheCamera({
  view: { way, offered, camera },
  moment,
  asking,
  onAgain,
  onLook,
}: {
  view: UpdateView;
  moment: Exclude<Moment, 'connect' | 'ask' | 'ready' | 'sending'>;
  asking: boolean;
  onAgain: () => void;
  onLook: () => void;
}) {
  const t = useStrings();
  const words = {
    confirm: [t.update.confirmTitle, t.update.confirmText],
    writing: [t.update.writing, t.update.writingText],
    written: [t.update.written, t.update.writtenText],
    failed: [t.update.failed, t.update.failedText],
    later: [t.update.later, t.update.laterText],
  }[moment];
  const version = camera?.ours ? offered?.version : undefined;
  const { screen } = t.update;
  return (
    <div className="grid grid-cols-1 items-center gap-x-14 gap-y-10 @min-[800px]:grid-cols-[minmax(0,1fr)_minmax(0,390px)]">
      <div className="flex flex-col gap-6" aria-live="polite">
        <Heading title={words[0] ?? ''}>{words[1]}</Heading>
        {moment === 'confirm' && <Note>{way ? t.update.notShown : t.update.away}</Note>}
        {asking ? (
          <WaitingForCamera>{t.update.asking}</WaitingForCamera>
        ) : (
          way && (
            <div className="flex flex-wrap gap-3">
              {moment !== 'later' && (
                <Button tone="primary" onClick={onLook}>
                  {moment === 'confirm'
                    ? t.update.itSays
                    : moment === 'written'
                      ? t.update.askVersion
                      : t.update.lookAgain}
                </Button>
              )}
              {(moment === 'confirm' || moment === 'failed' || moment === 'later') && (
                <Button tone={moment === 'later' ? 'primary' : 'plain'} onClick={onAgain}>
                  {t.update.again}
                </Button>
              )}
            </div>
          )
        )}
      </div>
      {moment === 'confirm' && (
        <CameraScreen
          words
          title={screen.title}
          {...(version && camera ? { line: t.guide.fromTo(camera.version, version) } : {})}
          text={screen.text}
          keys={[
            { key: 'MENU/OK', does: t.guide.install, main: true },
            { key: 'BACK', does: screen.later },
          ]}
        />
      )}
      {moment === 'written' && (
        <CameraScreen
          words
          done
          title={screen.written}
          {...(version ? { line: `FUREZ ${version}` } : {})}
          text={screen.writtenText}
          keys={[{ key: 'MENU/OK', does: screen.close, main: true }]}
        />
      )}
    </div>
  );
}

function Problem({
  during,
  error,
  onRetry,
  onCard,
}: {
  during: Asking;
  error: AppError;
  onRetry: () => void;
  onCard: () => void;
}) {
  const t = useStrings();
  const needsCard =
    error.kind === 'NO_RECEIVER' || error.kind === 'UPDATE_FROM_CARD' || error.kind === 'UPDATE_OTHER_START';
  return (
    <div className="flex flex-col gap-6">
      {needsCard ? (
        <Heading title={t.update.withCard}>{say(error.message, t)}</Heading>
      ) : (
        <Outcome tone="bad" title={during === 'update.send' ? t.update.problem : t.update.problemAsk}>
          {say(error.message, t)}
        </Outcome>
      )}
      <div className="flex flex-wrap gap-3">
        {needsCard && (
          <Button tone="primary" onClick={onCard}>
            {t.update.toCard}
          </Button>
        )}
        <Button tone={needsCard ? 'quiet' : 'primary'} onClick={onRetry}>
          {t.update.retry}
        </Button>
      </div>
    </div>
  );
}
