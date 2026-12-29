import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  INTERFACE_FOR,
  type AppError,
  type InterfaceCardView,
  type InterfaceStatus,
  type InterfaceStep,
} from '../../shared/api';
import { Choice } from '../components/Choice';
import { Note, Outcome, statesAt, Steps, Waiting, type StepState } from '../components/Flow';
import { InterfaceGuide } from '../components/InterfaceGuide';
import { Button, Crossfade, Sheet, Toolbar } from '../components/ui';
import { attempt, call, errorText, useEvent } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { KEYS, useCamera } from '../lib/queries';
import { useLastCamera } from '../lib/slots';
import { placeOf } from '../lib/places';
import { useUi } from '../lib/store';

const PLACE = placeOf('interface');

/*
 * The FUREZ interface for the camera itself: which version is where, one button that puts the newest one on a
 * memory card, and then the way through the camera, one large step at a time. The camera takes it only from a card,
 * so this is the one place of the app where a cable or Bluetooth cannot help.
 */

/** A card put in shows up within this time while the view is open. */
const CARD_POLL_MS = 2000;
/** The public versions are looked at again after this time, when the view opens. */
const CHECK_AFTER_MS = 60 * 60 * 1000;

export function InterfaceView() {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const [writing, setWriting] = useState<InterfaceCardView>();
  /** The version the way through the camera is shown for. */
  const [guide, setGuide] = useState<string>();
  const status = useQuery({
    queryKey: KEYS.interface,
    queryFn: () => call('interface.status'),
    // Not while a card is written: it comes and goes then.
    refetchInterval: writing || guide ? false : CARD_POLL_MS,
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
      toast(`Version ${next.available ?? ''} ist geladen und geprüft`, 'good');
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
      toast(`FUREZ ${guide} ist in der Kamera`, 'good');
    }
    setGuide(undefined);
  };

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={PLACE.name} line={PLACE.line}>
        {guide ? (
          <Button
            tone="quiet"
            onClick={() => {
              setGuide(undefined);
            }}
          >
            Zur Übersicht
          </Button>
        ) : (
          <Button
            tone="quiet"
            disabled={check.isPending}
            onClick={() => {
              look(undefined, {
                onSuccess: (next) => {
                  toast(
                    next.online ? `Version ${next.online.version} ist da` : 'Du hast die neueste Version',
                  );
                },
                onError: (error) => {
                  toast(errorText(error), 'bad');
                },
              });
            }}
          >
            {check.isPending ? 'Suche …' : 'Nach Updates suchen'}
          </Button>
        )}
      </Toolbar>
      <div className="scroll-area min-h-0 flex-1">
        <Crossfade id={guide ? 'guide' : 'overview'} className="min-h-full">
          {status.data &&
            (guide ? (
              <InterfaceGuide
                version={guide}
                from={status.data.installed?.version}
                onDone={() => void confirm()}
              />
            ) : (
              <Overview
                status={status.data}
                loading={download.isPending}
                onLoad={() => {
                  download.mutate();
                }}
                onWrite={setWriting}
                onGuide={setGuide}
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

/** What is known about the camera's firmware from its last time on the cable; nothing when it never was. */
function useFirmware(): { known: string | undefined; fits: boolean } {
  const camera = useCamera();
  const last = useLastCamera((state) => state.last);
  const seen = camera.data ?? last;
  if (!seen) return { known: undefined, fits: true };
  return {
    known: `${seen.model}, Firmware ${seen.firmware}`,
    fits: seen.model === INTERFACE_FOR.model && seen.firmware === INTERFACE_FOR.firmware,
  };
}

function Overview({
  status,
  loading,
  onLoad,
  onWrite,
  onGuide,
}: {
  status: InterfaceStatus;
  loading: boolean;
  onLoad: () => void;
  onWrite: (card: InterfaceCardView) => void;
  onGuide: (version: string) => void;
}) {
  const { available, untested, online, installed, cards } = status;
  const [chosen, setChosen] = useState<string>();
  const firmware = useFirmware();
  const card = cards.find((entry) => entry.id === chosen) ?? cards[0];
  /** Ready for the camera: the newest version the app has, or a newer one from elsewhere. */
  const ready = card !== undefined && card.version !== null && (card.version === available || card.ahead);
  const upToDate = available !== null && installed?.version === available && !online;

  return (
    <div className="flex max-w-[880px] flex-col gap-11 page pt-4 pb-14">
      <header className="flex flex-col gap-1.5">
        <h2 className="text-lg font-medium text-chalk">
          {upToDate ? 'Deine Kamera hat die neueste Version' : `FUREZ ${available ?? ''} ist bereit`}
        </h2>
        <p className="max-w-[60ch] text-md text-dim">
          {upToDate
            ? 'Es gibt nichts zu tun.'
            : 'Die ruhige Oberfläche für deine X-E5. Die Kamera nimmt sie nur von einer Speicherkarte: Karte hier beschreiben, dann in der Kamera einbauen.'}
        </p>
      </header>

      <dl className="flex max-w-[620px] flex-col gap-4">
        <Place
          label="In der Kamera"
          value={installed?.version ?? '–'}
          current={available !== null && installed?.version === available}
          note={
            installed ? `Eingebaut am ${DAY.format(new Date(installed.at))}` : 'Noch nicht hier bestätigt'
          }
        />
        <Place
          label="Auf der Karte"
          value={card ? (card.version === null ? '–' : card.version || '?') : '–'}
          current={available !== null && card?.version === available}
          note={
            !card
              ? 'Keine Karte im Mac'
              : card.version === null
                ? `„${card.name}“, ohne FUREZ`
                : `„${card.name}“`
          }
        />
        <Place
          label="In der App"
          value={available ?? '–'}
          current={available !== null}
          note={
            online
              ? `${online.version} ist erschienen`
              : status.checkedAt
                ? `Geprüft ${formatDateTime(status.checkedAt)}`
                : 'Noch nicht nach Updates gesucht'
          }
        />
      </dl>

      {untested && !online && (
        <p className="-mt-5 max-w-[72ch] text-base text-dim">
          Version {untested} liegt schon bereit. Sie wird erst angeboten, wenn sie an einer Kamera geprüft
          ist.
        </p>
      )}

      {online && (
        <section className="flex max-w-[720px] items-center justify-between gap-8" aria-label="Neue Version">
          <div className="flex flex-col gap-1">
            <h3 className="text-lg font-medium text-chalk">Version {online.version} ist da</h3>
            <p className="text-base text-dim">
              Wird geladen und Byte für Byte geprüft, bevor sie auf eine Karte kommt.
            </p>
          </div>
          <Button tone="primary" disabled={loading} onClick={onLoad}>
            {loading ? 'Lade …' : `${online.version} laden`}
          </Button>
        </section>
      )}

      <section className="flex flex-col gap-6" aria-label="Karte">
        {!firmware.fits ? (
          <Note tone="warn">
            Deine Kamera ist eine {firmware.known}. Diese Oberfläche passt nur zur {INTERFACE_FOR.model} mit
            Firmware {INTERFACE_FOR.firmware} und lässt sich darum hier nicht übertragen.
          </Note>
        ) : !card ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-lg font-medium text-chalk">
              {upToDate ? 'Noch einmal einbauen' : 'Karte einstecken'}
            </h3>
            <p className="max-w-[60ch] text-md text-dim">
              {upToDate
                ? 'Falls du es je brauchst: Stecke die Speicherkarte in den Kartenleser am Mac. Sie erscheint hier von selbst.'
                : 'Nimm die Speicherkarte aus der Kamera und stecke sie in den Kartenleser am Mac. Sie erscheint hier von selbst.'}
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <h3 className="text-lg font-medium text-chalk">
                {ready ? 'Diese Karte ist fertig' : `Karte „${card.name}“`}
              </h3>
              <p className="max-w-[60ch] text-md text-dim">
                {card.ahead
                  ? card.version === untested
                    ? `Darauf ist Version ${card.version}, die noch an keiner Kamera geprüft ist. Sie bleibt, wie sie ist.`
                    : `Darauf ist mit ${card.version ?? ''} schon eine neuere Version als in dieser App. Sie bleibt, wie sie ist.`
                  : card.problem
                    ? PROBLEMS[card.problem]
                    : ready
                      ? `Version ${available ?? ''} ist schon darauf. Weiter geht es an der Kamera.`
                      : 'Drei kleine Dateien kommen dazu. Deine Fotos und alles andere bleiben, wie sie sind.'}
              </p>
            </div>
            {cards.length > 1 && (
              <Choice
                label="Karte wählen"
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
              FUREZ {available} auf die Karte übertragen
            </Button>
          )}
          {firmware.fits && ready && (
            <Button
              tone="primary"
              onClick={() => {
                onGuide(card.version ?? '');
              }}
            >
              Weiter an der Kamera
            </Button>
          )}
          {firmware.fits && !ready && available && (
            <Button
              tone={card ? 'quiet' : 'plain'}
              onClick={() => {
                onGuide(available);
              }}
            >
              Anleitung für die Kamera
            </Button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-3 text-sm text-faint" aria-label="Gut zu wissen">
        <p className="max-w-[80ch]">
          Hier wird nur die Karte beschrieben. In den Speicher der Kamera schreibt erst die Kamera selbst,
          wenn du dort MENU/OK drückst.
        </p>
        <p className="max-w-[80ch]">
          Nur für die {INTERFACE_FOR.model} mit Firmware {INTERFACE_FOR.firmware}.{' '}
          {firmware.known && firmware.fits
            ? 'Deine Kamera passt.'
            : 'Die Version zeigt die Kamera, wenn du DISP/BACK gedrückt hältst und sie einschaltest.'}{' '}
          Das Ganze ist nicht von Fujifilm und geschieht auf eigenes Risiko. Vor einem Firmware-Update der
          Kamera FUREZ zuerst ausbauen.
        </p>
      </section>
    </div>
  );
}

const DAY = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long' });

const PROBLEMS: Record<NonNullable<InterfaceCardView['problem']>, string> = {
  locked:
    'Die Karte ist schreibgeschützt. Schiebe den kleinen Schieber an ihrer Seite von LOCK weg und stecke sie wieder ein.',
  format:
    'So wie diese Karte formatiert ist, kann die Kamera nicht von ihr starten. Formatiere sie in der Kamera, nachdem du deine Fotos gesichert hast. Diese App formatiert nie.',
  full: 'Die Karte ist voll. Zwei Megabyte müssen frei sein.',
};

/** One place a version can be, a row of the camera's menu: where on the left, which on the right. */
function Place({
  label,
  value,
  note,
  current,
}: {
  label: string;
  value: string;
  note: string;
  /** It is the newest one there is. */
  current: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-8">
      <dt className="flex min-w-0 flex-col">
        <span className="text-md font-medium text-plain">{label}</span>
        <span className="truncate text-sm text-faint">{note}</span>
      </dt>
      <dd className={`text-lg font-medium ${current ? 'text-accent' : 'text-dim'}`}>{value}</dd>
    </div>
  );
}

type Phase =
  | { kind: 'review' }
  | { kind: 'running'; step: InterfaceStep }
  | { kind: 'done'; ejected: boolean }
  | { kind: 'failed'; error: AppError; at: number };

const STEPS = ['Karte prüfen', 'Übertragen', 'Vergleichen', 'Auswerfen'] as const;
const RUN_INDEX: Record<InterfaceStep, number> = { write: 1, verify: 2, eject: 3 };
const RUNNING_TEXT: Record<InterfaceStep, string> = {
  write: 'Schreibe drei Dateien …',
  verify: 'Melde die Karte neu an und vergleiche Byte für Byte …',
  eject: 'Werfe die Karte aus …',
};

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
      ? statesAt(STEPS.length, 1).map((state) => (state === 'active' ? 'waiting' : state))
      : phase.kind === 'running'
        ? statesAt(STEPS.length, RUN_INDEX[phase.step])
        : phase.kind === 'done'
          ? statesAt(STEPS.length, STEPS.length)
          : statesAt(STEPS.length, phase.at).map((state) => (state === 'active' ? 'failed' : state));

  return (
    <Sheet
      open={card !== undefined}
      onClose={() => {
        if (phase.kind !== 'running') onClose();
      }}
      title={`FUREZ ${version} auf die Karte übertragen`}
      subtitle={shown && `Karte „${shown.name}“`}
      dismissable={phase.kind !== 'running'}
      status={
        phase.kind === 'running'
          ? 'Karte stecken lassen.'
          : phase.kind === 'review'
            ? 'Es wird nichts formatiert oder gelöscht.'
            : undefined
      }
      footer={
        phase.kind === 'review' ? (
          <>
            <Button tone="quiet" onClick={onClose}>
              Abbrechen
            </Button>
            <Button tone="primary" onClick={() => shown && void write(shown)}>
              Übertragen
            </Button>
          </>
        ) : phase.kind === 'running' ? (
          <Button disabled>Überträgt …</Button>
        ) : phase.kind === 'done' ? (
          <Button tone="primary" onClick={onGuide}>
            Weiter an der Kamera
          </Button>
        ) : (
          <Button onClick={onClose}>Schließen</Button>
        )
      }
    >
      <div className="flex min-h-[190px] flex-col gap-7">
        <Steps labels={STEPS} states={states} />
        <Crossfade id={phase.kind === 'running' ? phase.step : phase.kind}>
          {phase.kind === 'review' && (
            <div className="flex flex-col gap-4">
              <p className="max-w-[60ch] text-md text-dim">
                Die drei Dateien der Oberfläche kommen auf die Karte
                {shown?.version ? ` und ersetzen Version ${shown.version}` : ''}. Deine Fotos und alles andere
                bleiben, wie sie sind. Danach wird die Karte geprüft und ausgeworfen.
              </p>
              <Note tone="warn">
                Mit dieser Karte kann die Kamera in ihren eigenen Speicher schreiben. Sie tut es erst, wenn du
                an der Kamera MENU/OK drückst. Nur für {INTERFACE_FOR.model} mit Firmware{' '}
                {INTERFACE_FOR.firmware}.
              </Note>
            </div>
          )}
          {phase.kind === 'running' && <Waiting>{RUNNING_TEXT[phase.step]}</Waiting>}
          {phase.kind === 'done' && (
            <Outcome tone="good" title="Die Karte ist fertig">
              {phase.ejected
                ? 'Zurückgelesen und verglichen, alles stimmt. Du kannst sie herausnehmen.'
                : 'Zurückgelesen und verglichen, alles stimmt. Ein anderes Programm hält die Karte noch fest: Bitte im Finder auswerfen, bevor du sie herausnimmst.'}
            </Outcome>
          )}
          {phase.kind === 'failed' && (
            <Outcome tone="bad" title="Nicht übertragen">
              {phase.error.message} An deinen Fotos und an der Kamera hat sich nichts geändert.
            </Outcome>
          )}
        </Crossfade>
      </div>
    </Sheet>
  );
}
