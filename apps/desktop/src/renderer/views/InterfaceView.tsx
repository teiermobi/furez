import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  INTERFACE_FOR,
  type AppError,
  type InterfaceCardView,
  type InterfaceStatus,
  type InterfaceStep,
} from '../../shared/api';
import type { InterfaceNewsState } from '@frs/application';
import { compareVersions, FIRST_RECEIVER } from '@frs/domain';
import { say, type Strings } from '../../shared/i18n';
import { ChangeList } from '../components/ChangeList';
import { Choice } from '../components/Choice';
import { Note, Outcome, statesAt, Steps, Waiting, type StepState } from '../components/Flow';
import { InterfaceGuide } from '../components/InterfaceGuide';
import { Button, Crossfade, Sheet, Toolbar } from '../components/ui';
import { VersionPlace } from '../components/VersionPlace';
import { attempt, call, errorText, useEvent } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useStrings } from '../lib/language';
import { useFirmware } from '../lib/firmware';
import { KEYS, useInterfaceNews } from '../lib/queries';
import { useSeen } from '../lib/seen';
import { placeOf } from '../lib/places';
import { useUi } from '../lib/store';
import { UpdatePage } from './UpdatePage';

/*
 * The FUREZ interface for the camera itself: which version is where, one button that puts the newest one on a
 * memory card, and then the way through the camera, one large step at a time. A camera that has FUREZ 1.2 takes the
 * next version without a card; that is a page of its own (UpdatePage).
 */

/** A card put in shows up within this time while the view is open. */
const CARD_POLL_MS = 2000;
/** The public versions are looked at again after this time, when the view opens. */
const CHECK_AFTER_MS = 60 * 60 * 1000;

export function InterfaceView() {
  const t = useStrings();
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const [writing, setWriting] = useState<InterfaceCardView>();
  /** The version the way through the camera is shown for. */
  const [guide, setGuide] = useState<string>();
  /** The page for an update without a card is open. */
  const updating = useUi((state) => state.update !== undefined);
  const setUpdate = useUi((state) => state.setUpdate);
  const news = useInterfaceNews().data;
  const status = useQuery({
    queryKey: KEYS.interface,
    queryFn: () => call('interface.status'),
    // Not while a card is written: it comes and goes then.
    refetchInterval: writing || guide || updating ? false : CARD_POLL_MS,
  });
  const keep = useCallback(
    (next: InterfaceStatus) => {
      client.setQueryData(KEYS.interface, next);
    },
    [client],
  );
  const check = useMutation({ mutationFn: () => call('interface.check'), onSuccess: keep });
  const download = useMutation({
    mutationFn: () => call('interface.download'),
    onSuccess: (next) => {
      keep(next);
      void client.invalidateQueries({ queryKey: KEYS.update });
      toast(t.interface.loaded(next.available ?? ''), 'good');
    },
    onError: (error) => {
      toast(errorText(error), 'bad');
    },
  });

  // Looked up once per visit, and only when the last look is a while ago.
  const { mutate: look } = check;
  const checkedAt = status.data?.checkedAt;
  useEffect(() => {
    if (checkedAt === undefined) return;
    if (checkedAt === null || Date.now() - Date.parse(checkedAt) > CHECK_AFTER_MS) look();
  }, [checkedAt, look]);

  const confirm = async (): Promise<void> => {
    if (guide) {
      const reply = await attempt('interface.confirm', { version: guide });
      if (reply.ok) keep(reply.value);
      toast(t.interface.inCamera(guide), 'good');
    }
    setGuide(undefined);
  };
  const place = placeOf('interface', t);
  const { fits } = useFirmware();
  const fresh = news?.fresh && fits ? news.version : null;
  const see = useMemo(() => {
    if (fresh === null) return undefined;
    return () => void attempt('interface.see', { version: fresh });
  }, [fresh]);
  useSeen('interface', see);

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={updating ? t.update.title : place.name} line={updating ? t.update.line : place.line}>
        {guide || updating ? (
          <Button
            tone="quiet"
            onClick={() => {
              setGuide(undefined);
              setUpdate(undefined);
              void client.invalidateQueries({ queryKey: KEYS.interface });
            }}
          >
            {t.interface.overview}
          </Button>
        ) : (
          <Button
            tone="quiet"
            disabled={check.isPending}
            onClick={() => {
              look(undefined, {
                onSuccess: (next) => {
                  toast(next.online ? t.interface.isThere(next.online.version) : t.interface.newest);
                },
                onError: (error) => {
                  toast(errorText(error), 'bad');
                },
              });
            }}
          >
            {check.isPending ? t.common.searching : t.interface.check}
          </Button>
        )}
      </Toolbar>
      <div className="scroll-area min-h-0 flex-1">
        <Crossfade id={updating ? 'update' : guide ? 'guide' : 'overview'} className="@container min-h-full">
          {updating && (
            <UpdatePage
              onCard={() => {
                setUpdate(undefined);
              }}
            />
          )}
          {!updating &&
            status.data &&
            (guide ? (
              <InterfaceGuide
                version={guide}
                from={status.data.installed?.version}
                onDone={() => void confirm()}
              />
            ) : (
              <Overview
                status={status.data}
                news={news}
                loading={download.isPending}
                onLoad={() => {
                  download.mutate();
                }}
                onWrite={setWriting}
                onGuide={setGuide}
                onUpdate={() => {
                  setUpdate('open');
                }}
                onBring={() => {
                  setUpdate('bringing');
                }}
              />
            ))}
          {status.isError && <p className="page pt-4 text-base text-warn">{errorText(status.error)}</p>}
        </Crossfade>
      </div>
      <CardSheet
        card={writing}
        version={status.data?.available ?? ''}
        onClose={() => {
          setWriting(undefined);
          void client.invalidateQueries({ queryKey: KEYS.interface });
        }}
        onGuide={() => {
          setWriting(undefined);
          setGuide(status.data?.available ?? undefined);
        }}
      />
    </div>
  );
}

function Overview({
  status,
  news,
  loading,
  onLoad,
  onWrite,
  onGuide,
  onUpdate,
  onBring,
}: {
  status: InterfaceStatus;
  news: InterfaceNewsState | undefined;
  loading: boolean;
  onLoad: () => void;
  onWrite: (card: InterfaceCardView) => void;
  onGuide: (version: string) => void;
  onUpdate: () => void;
  onBring: () => void;
}) {
  const t = useStrings();
  const { available, untested, online, installed, cards } = status;
  const [chosen, setChosen] = useState<string>();
  const firmware = useFirmware();
  const card = cards.find((entry) => entry.id === chosen) ?? cards[0];
  /** Ready for the camera: the newest version the app has, or a newer one from elsewhere. */
  const ready = card !== undefined && card.version !== null && (card.version === available || card.ahead);
  const upToDate = available !== null && installed?.version === available && !online;
  /** The camera does not have it yet. */
  const version = news?.version ?? null;

  return (
    <div className="flex max-w-[880px] flex-col gap-11 page pt-4 pb-14">
      {news !== undefined && version !== null && firmware.fits ? (
        <News
          news={news}
          version={version}
          loading={loading}
          onBring={onBring}
          onLoad={online ? onLoad : undefined}
        />
      ) : (
        <header className="flex flex-col gap-1.5">
          <h2 className="text-lg font-medium text-chalk">
            {upToDate ? t.interface.upToDate : t.interface.ready(available ?? '')}
          </h2>
          <p className="max-w-[60ch] text-md text-dim">
            {upToDate ? t.interface.nothingToDo : t.interface.intro}
          </p>
        </header>
      )}

      <dl className="flex max-w-[620px] flex-col gap-4">
        <VersionPlace
          label={t.interface.whereCamera}
          value={installed?.version ?? '–'}
          current={available !== null && installed?.version === available}
          note={installed ? t.interface.installedOn(dayOf(installed.at, t)) : t.interface.notConfirmed}
        />
        <VersionPlace
          label={t.interface.whereCard}
          value={card ? (card.version === null ? '–' : card.version || '?') : '–'}
          current={available !== null && card?.version === available}
          note={
            !card
              ? t.interface.noCard
              : card.version === null
                ? t.interface.cardWithout(card.name)
                : t.interface.cardName(card.name)
          }
        />
        <VersionPlace
          label={t.interface.whereApp}
          value={available ?? '–'}
          current={available !== null && !online}
          note={
            online
              ? t.interface.released(online.version)
              : status.checkedAt
                ? t.interface.checked(formatDateTime(status.checkedAt, t))
                : t.interface.neverChecked
          }
        />
      </dl>

      {untested && !online && (
        <p className="-mt-5 max-w-[72ch] text-base text-dim">{t.interface.untested(untested)}</p>
      )}

      {online && version === null && (
        <section
          className="flex max-w-[720px] items-center justify-between gap-8"
          aria-label={t.interface.newVersion}
        >
          <div className="flex flex-col gap-1">
            <h3 className="text-lg font-medium text-chalk">{t.interface.isThere(online.version)}</h3>
            <p className="text-base text-dim">{t.interface.loadText}</p>
          </div>
          <Button tone="primary" disabled={loading} onClick={onLoad}>
            {loading ? t.interface.loading : t.interface.load(online.version)}
          </Button>
        </section>
      )}

      <section className="flex flex-col gap-6" aria-label={t.interface.card}>
        {!firmware.fits ? (
          <Note tone="warn">
            {t.interface.wrongCamera(firmware.known ?? '', INTERFACE_FOR.model, INTERFACE_FOR.firmware)}
          </Note>
        ) : !card ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-lg font-medium text-chalk">
              {upToDate ? t.interface.again : t.interface.insert}
            </h3>
            <p className="max-w-[60ch] text-md text-dim">
              {upToDate ? t.interface.againText : t.interface.insertText}
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <h3 className="text-lg font-medium text-chalk">
                {ready ? t.interface.cardReady : t.interface.cardTitle(card.name)}
              </h3>
              <p className="max-w-[60ch] text-md text-dim">
                {card.ahead
                  ? card.version === untested
                    ? t.interface.cardUntested(card.version ?? '')
                    : t.interface.cardAhead(card.version ?? '')
                  : card.problem
                    ? t.interface.problems[card.problem]
                    : ready
                      ? t.interface.cardHas(available ?? '')
                      : t.interface.cardAdds}
              </p>
            </div>
            {cards.length > 1 && (
              <Choice
                label={t.interface.chooseCard}
                value={card.id}
                options={cards.map((entry) => ({ value: entry.id, label: entry.name }))}
                onChange={setChosen}
              />
            )}
          </>
        )}
        <div className="flex flex-wrap gap-3">
          {firmware.fits && card && !card.problem && !ready && (
            <Button
              // One accent only: with a newer version to load, that comes first.
              tone={online ? 'plain' : 'primary'}
              onClick={() => {
                onWrite(card);
              }}
            >
              {t.interface.write(available ?? '')}
            </Button>
          )}
          {firmware.fits && ready && (
            <Button
              tone="primary"
              onClick={() => {
                onGuide(card.version ?? '');
              }}
            >
              {t.interface.continue}
            </Button>
          )}
          {firmware.fits && !ready && available && (
            <Button
              tone={card ? 'quiet' : 'plain'}
              onClick={() => {
                onGuide(available);
              }}
            >
              {t.interface.guide}
            </Button>
          )}
        </div>
      </section>

      {firmware.fits && (
        <section
          className="flex max-w-[720px] items-center justify-between gap-8"
          aria-label={t.update.withoutCard}
        >
          <div className="flex flex-col gap-1">
            <h3 className="text-lg font-medium text-chalk">{t.update.withoutCard}</h3>
            <p className="max-w-[60ch] text-base text-dim">{t.update.withoutCardText}</p>
          </div>
          <Button onClick={onUpdate}>{t.update.title}</Button>
        </section>
      )}

      <section className="flex flex-col gap-3 text-sm text-faint" aria-label={t.interface.goodToKnow}>
        <p className="max-w-[80ch]">{t.interface.onlyCard}</p>
        <p className="max-w-[80ch]">
          {t.interface.onlyFor(INTERFACE_FOR.model, INTERFACE_FOR.firmware)}{' '}
          {firmware.known && firmware.fits ? t.interface.fits : t.interface.howToSee} {t.interface.ownRisk}
        </p>
      </section>
    </div>
  );
}

/** A version the camera does not have yet: what it brings, and the one button that takes it there. */
function News({
  news: { installed, changes },
  version,
  loading,
  onBring,
  onLoad,
}: {
  news: InterfaceNewsState;
  version: string;
  loading: boolean;
  onBring: () => void;
  /** Fetches it for a card; missing once it is there. */
  onLoad: (() => void) | undefined;
}) {
  const t = useStrings();
  const byCard = installed !== null && compareVersions(installed, FIRST_RECEIVER) < 0;
  return (
    <section className="flex flex-col gap-8" aria-labelledby="interface-news">
      <header className="flex flex-col gap-1.5">
        <h2 id="interface-news" className="text-lg font-medium text-chalk">
          {t.interface.newsTitle(version)}
        </h2>
        <p className="max-w-[60ch] text-md text-dim">
          {installed !== null && t.interface.runsOn(installed)}{' '}
          {byCard ? t.interface.byCardText : t.interface.bringText}
        </p>
      </header>
      {(!byCard || onLoad) && (
        <div className="flex flex-wrap gap-3">
          {!byCard && (
            <Button tone="primary" onClick={onBring}>
              {t.interface.bring}
            </Button>
          )}
          {onLoad && (
            <Button tone={byCard ? 'primary' : 'quiet'} disabled={loading} onClick={onLoad}>
              {loading ? t.interface.loading : t.interface.forCard}
            </Button>
          )}
        </div>
      )}
      {changes.length > 0 && <ChangeList versions={changes} />}
    </section>
  );
}

/** "29. Dezember", "29 December" */
function dayOf(at: string, t: Strings): string {
  return new Date(at).toLocaleDateString(t.locale, { day: 'numeric', month: 'long' });
}

type Phase =
  | { kind: 'review' }
  | { kind: 'running'; step: InterfaceStep }
  | { kind: 'done'; ejected: boolean }
  | { kind: 'failed'; error: AppError; at: number };

const RUN_INDEX: Record<InterfaceStep, number> = { write: 1, verify: 2, eject: 3 };

/** Putting the interface on the card: review, one click, and the same line of steps as every other write. */
function CardSheet({
  card,
  version,
  onClose,
  onGuide,
}: {
  card: InterfaceCardView | undefined;
  version: string;
  onClose: () => void;
  onGuide: () => void;
}) {
  const t = useStrings();
  const { check, write: transfer, verify, eject } = t.interface.steps;
  const steps = [check, transfer, verify, eject];
  const [phase, setPhase] = useState<Phase>({ kind: 'review' });
  const [shown, setShown] = useState(card);
  if (card && card !== shown) {
    setShown(card);
    setPhase({ kind: 'review' });
  }
  const onStep = useCallback((event: { step: InterfaceStep }) => {
    setPhase((current) => (current.kind === 'running' ? { kind: 'running', step: event.step } : current));
  }, []);
  useEvent('interface.step', onStep);

  const write = async (target: InterfaceCardView): Promise<void> => {
    setPhase({ kind: 'running', step: 'write' });
    const reply = await attempt('interface.write', { card: target.id });
    setPhase((current) =>
      reply.ok
        ? { kind: 'done', ejected: reply.value.ejected }
        : {
            kind: 'failed',
            error: reply.error,
            at: current.kind === 'running' ? RUN_INDEX[current.step] : 1,
          },
    );
  };

  const states: StepState[] =
    phase.kind === 'review'
      ? statesAt(steps.length, 1).map((state) => (state === 'active' ? 'waiting' : state))
      : phase.kind === 'running'
        ? statesAt(steps.length, RUN_INDEX[phase.step])
        : phase.kind === 'done'
          ? statesAt(steps.length, steps.length)
          : statesAt(steps.length, phase.at).map((state) => (state === 'active' ? 'failed' : state));

  return (
    <Sheet
      open={card !== undefined}
      onClose={() => {
        if (phase.kind !== 'running') onClose();
      }}
      title={t.interface.write(version)}
      subtitle={shown && t.interface.cardTitle(shown.name)}
      dismissable={phase.kind !== 'running'}
      status={
        phase.kind === 'running'
          ? t.interface.keepCard
          : phase.kind === 'review'
            ? t.interface.nothingErased
            : undefined
      }
      footer={
        phase.kind === 'review' ? (
          <>
            <Button tone="quiet" onClick={onClose}>
              {t.common.cancel}
            </Button>
            <Button tone="primary" onClick={() => shown && void write(shown)}>
              {t.common.transfer}
            </Button>
          </>
        ) : phase.kind === 'running' ? (
          <Button disabled>{t.common.transferring}</Button>
        ) : phase.kind === 'done' ? (
          <Button tone="primary" onClick={onGuide}>
            {t.interface.continue}
          </Button>
        ) : (
          <Button onClick={onClose}>{t.common.close}</Button>
        )
      }
    >
      <div className="flex min-h-[190px] flex-col gap-7">
        <Steps labels={steps} states={states} />
        <Crossfade id={phase.kind === 'running' ? phase.step : phase.kind}>
          {phase.kind === 'review' && (
            <div className="flex flex-col gap-4">
              <p className="max-w-[60ch] text-md text-dim">
                {shown?.version ? t.interface.reviewReplace(shown.version) : t.interface.review}
              </p>
              <Note tone="warn">
                {t.interface.reviewWarning(INTERFACE_FOR.model, INTERFACE_FOR.firmware)}
              </Note>
            </div>
          )}
          {phase.kind === 'running' && <Waiting>{t.interface.running[phase.step]}</Waiting>}
          {phase.kind === 'done' && (
            <Outcome tone="good" title={t.interface.doneTitle}>
              {phase.ejected ? t.interface.doneText : t.interface.doneHeld}
            </Outcome>
          )}
          {phase.kind === 'failed' && (
            <Outcome tone="bad" title={t.interface.failedTitle}>
              {say(phase.error.message, t)} {t.interface.failedText}
            </Outcome>
          )}
        </Crossfade>
      </div>
    </Sheet>
  );
}
