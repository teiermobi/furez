import { useCallback, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BluetoothFinding, PendingOperation } from '@frs/application';
import { INTERFACE_FOR, type AppError, type BluetoothStatus, type BluetoothStep } from '../../shared/api';
import { Note, statesAt, Steps } from '../components/Flow';
import { ReadAgain, Reading, SlotDetail, SlotHeader, SlotsLayout } from '../components/SlotParts';
import { Button, Crossfade, Toolbar } from '../components/ui';
import { attempt, call, errorText, useEvent } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { KEYS, useCamera, useRecipes } from '../lib/queries';
import { slotContents } from '../lib/slots';
import { nameOf } from '../lib/places';
import { BLUETOOTH_NAME, useUi } from '../lib/store';

/*
 * Recipes without a cable. The first time is a short way of four steps: pair, send the settings back unchanged,
 * switch the camera off and on, compare. Only then can a recipe be written, and the view is just the camera's slots.
 * Labels are the ones of the X-E5 since firmware 1.10 (German supplement to the manual, page 255).
 */

const POLL_MS = 1500;
const WAY = ['Verbinden', 'Probe', 'Aus und ein', 'Bereit'] as const;

type Work = 'scan' | 'connect' | 'trial' | 'compare' | 'recover';

/** Which page the state of things calls for. */
type Page =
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
  const client = useQueryClient();
  const go = useUi((state) => state.go);
  const toast = useUi((state) => state.toast);
  const writing = useUi((state) => state.writing);
  const [work, setWork] = useState<Work>();
  const [step, setStep] = useState<BluetoothStep>('backup');
  const [error, setError] = useState<AppError>();
  const [found, setFound] = useState<BluetoothFinding[]>();
  const cabled = Boolean(useCamera().data);
  const backups = useQuery({ queryKey: KEYS.backups, queryFn: () => call('camera.backups') });
  const status = useQuery({
    queryKey: KEYS.bluetooth,
    queryFn: () => call('bluetooth.status'),
    // Not while something runs: the page belongs to it until it is through.
    refetchInterval: work !== undefined || writing ? false : POLL_MS,
  });

  const onStep = useCallback((event: { step: BluetoothStep }) => {
    setStep(event.step);
  }, []);
  useEvent('bluetooth.step', onStep);

  /** Runs one thing after another; the page changes when all of it is through. */
  const run = async (first: Work, action: () => Promise<AppError | undefined>): Promise<void> => {
    setWork(first);
    setStep('backup');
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
    toast('Bluetooth ist bereit', 'good');
    return undefined;
  };
  const connectTo = async (id: string): Promise<AppError | undefined> => {
    setWork('connect');
    const reply = await attempt('bluetooth.connect', { id });
    if (!reply.ok) return reply.error;
    setFound(undefined);
    // The camera may have been changed by hand since the last time.
    client.removeQueries({ queryKey: KEYS.bluetoothSlots });
    if (reply.value !== 'returned') return undefined;
    // Only when the camera was really off in between; otherwise the page asks for it.
    const now = await attempt('bluetooth.status');
    return now.ok && now.value.reconnected ? compare() : undefined;
  };
  const search = (): Promise<void> =>
    run('scan', async () => {
      setFound(undefined);
      const reply = await attempt('bluetooth.scan');
      if (!reply.ok) return reply.error;
      const [only] = reply.value;
      if (only && reply.value.length === 1) return connectTo(only.id);
      setFound(reply.value);
      return undefined;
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
      if (reply.ok) toast('Backup zurückgespielt und geprüft', 'good');
      return reply.ok ? undefined : reply.error;
    });
  const dismiss = (operation: PendingOperation): Promise<void> =>
    run('recover', async () => {
      const reply = await attempt('bluetooth.dismiss', { operationId: operation.id });
      return reply.ok ? undefined : reply.error;
    });
  const disconnect = async (): Promise<void> => {
    setError(undefined);
    await attempt('bluetooth.disconnect');
    await client.invalidateQueries({ queryKey: KEYS.bluetooth, exact: true });
  };

  const hasUsbBackup = backups.data?.some((entry) => entry.transport !== 'bluetooth') ?? true;
  const page = status.data && pageOf(status.data, hasUsbBackup, work);
  const at = page && WAY_INDEX[page];
  const cable = cabled && (
    <Note tone="warn">
      Das USB-Kabel steckt noch. Solange gibt die Kamera über Bluetooth nichts heraus. Bitte abziehen.
    </Note>
  );
  // The note about the cable already says it.
  const told = cabled && error?.kind === 'CAMERA_BUSY';
  const failure = error && !told && work === undefined && <Note tone="warn">{error.message}</Note>;

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={BLUETOOTH_NAME} line="Rezepte ohne Kabel übertragen">
        {page === 'ready' && <ReadButton />}
        {/* Not while the camera has to switch itself off: letting go here would look the same. */}
        {status.data?.camera && page !== 'switchOff' && (
          <Button tone="quiet" disabled={work !== undefined} onClick={() => void disconnect()}>
            Trennen
          </Button>
        )}
        <Button
          tone="quiet"
          disabled={work !== undefined}
          onClick={() => {
            go('camera');
          }}
        >
          Zurück
        </Button>
      </Toolbar>
      {page === 'ready' && status.data?.camera ? (
        <Slots paused={writing !== undefined} cable={cable} />
      ) : (
        <div className="scroll-area min-h-0 flex-1">
          <Crossfade id={page ?? 'reading'}>
            <div className="flex max-w-[880px] flex-col gap-11 page pt-4 pb-14">
              {at !== undefined && <Steps labels={WAY} states={statesAt(WAY.length, at)} />}

              {status.isError && <Note tone="warn">{errorText(status.error)}</Note>}

              {page === 'power' && status.data && <Power power={status.data.power} />}

              {page === 'running' && (
                <Part title="Die Übertragung läuft noch">
                  Kamera eingeschaltet lassen und nicht bedienen.
                </Part>
              )}

              {page === 'backupFirst' && (
                <Part
                  title="Zuerst ein Backup über das Kabel"
                  action={
                    <Button
                      tone="primary"
                      onClick={() => {
                        go('camera');
                      }}
                    >
                      Zu „{nameOf('camera')}“
                    </Button>
                  }
                >
                  Bluetooth braucht einen sicheren Stand, zu dem du immer zurückkannst. Schließe die Kamera
                  einmal per USB an und wähle dort „Jetzt sichern“.
                </Part>
              )}

              {(page === 'connect' || page === 'switchOn') &&
                (work === 'connect' || work === 'compare' ? (
                  <Connecting comparing={work === 'compare'} paired={page === 'switchOn'} />
                ) : (
                  <Part
                    title={page === 'switchOn' ? 'Jetzt wieder einschalten' : 'Kamera verbinden'}
                    action={
                      <Button
                        tone="primary"
                        disabled={work === 'scan' || cabled}
                        onClick={() => void search()}
                      >
                        {work === 'scan'
                          ? 'Suche …'
                          : page === 'switchOn'
                            ? 'Verbinden und vergleichen'
                            : found
                              ? 'Noch einmal suchen'
                              : 'Kamera suchen'}
                      </Button>
                    }
                    more={
                      <>
                        {failure}
                        {cable}
                        {status.data?.pending && <Interrupted operation={status.data.pending} />}
                        {page === 'connect' && <PairingSteps />}
                        {found && <Found cameras={found} onConnect={(id) => void connect(id)} />}
                      </>
                    }
                  >
                    {page === 'switchOn'
                      ? 'Die Verbindung ist getrennt. Schalte die Kamera ein und warte, bis das Bild da ist. Die App verbindet sich neu und vergleicht noch einmal.'
                      : `Deine ${INTERFACE_FOR.model} nimmt Rezepte auch über Bluetooth. Vor jedem Übertragen entsteht ein Backup, danach wird jedes Byte verglichen.`}
                  </Part>
                ))}

              {page === 'pending' && status.data?.pending && (
                <Part
                  title="Unvollständiger Vorgang"
                  action={
                    <>
                      <Button
                        tone="primary"
                        disabled={work !== undefined || cabled}
                        onClick={() => status.data.pending && void recover(status.data.pending)}
                      >
                        {work === 'recover' ? 'Spiele zurück …' : 'Backup zurückspielen'}
                      </Button>
                      <Button
                        tone="quiet"
                        disabled={work !== undefined}
                        onClick={() => status.data.pending && void dismiss(status.data.pending)}
                      >
                        Kamera so lassen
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
                  {status.data.pending.target} wurde am {formatDateTime(status.data.pending.startedAt)}{' '}
                  unterbrochen. Unmittelbar davor hat die App alle Einstellungen gesichert. Dieses Backup
                  jetzt zurückspielen?
                </Part>
              )}

              {page === 'trial' && (
                <Part
                  title="Zuerst eine Probe"
                  action={
                    <Button
                      tone="primary"
                      disabled={work !== undefined || cabled}
                      onClick={() => void tryOut()}
                    >
                      {work === 'trial' ? 'Probe läuft …' : 'Probe starten'}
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
                  Die App sichert alle Einstellungen der Kamera und schickt sie genau so zurück. Danach liest
                  sie noch einmal und vergleicht. An deinen Rezepten ändert sich nichts.
                </Part>
              )}

              {page === 'switchOff' && (
                <Part title="Kamera ausschalten">
                  Die Probe kam unverändert zurück. Jetzt zeigt sich, ob die Kamera das auch nach dem
                  Einschalten so behält. Schalte sie aus; hier geht es dann von selbst weiter. Wenn nicht,
                  nimm den Akku kurz heraus.
                </Part>
              )}

              {page === 'compare' && (
                <Part
                  title="Noch einmal vergleichen"
                  action={
                    <>
                      <Button
                        tone="primary"
                        disabled={work !== undefined || cabled}
                        onClick={() => void run('compare', compare)}
                      >
                        {work === 'compare' ? 'Vergleiche …' : 'Vergleichen'}
                      </Button>
                      <Button
                        tone="quiet"
                        disabled={work !== undefined || cabled}
                        onClick={() => void tryOut()}
                      >
                        {work === 'trial' ? 'Probe läuft …' : 'Probe wiederholen'}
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
                  Die Kamera war aus und ist wieder da. Stehen dieselben Einstellungen darin wie nach der
                  Probe, ist Bluetooth bereit.
                </Part>
              )}

              {page !== undefined && page !== 'power' && (
                <p className="max-w-[72ch] text-sm text-faint">
                  Nur für die {INTERFACE_FOR.model} mit Firmware {INTERFACE_FOR.firmware}. Bluetooth ist noch
                  ein Test: Über das Kabel geht alles wie gewohnt weiter.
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

function Connecting({ comparing, paired }: { comparing: boolean; paired: boolean }) {
  if (comparing)
    return (
      <Part title="Vergleiche …">
        Die App liest die Einstellungen der Kamera und vergleicht sie mit der Probe.
      </Part>
    );
  if (paired) return <Part title="Verbinde …">Kamera eingeschaltet lassen.</Part>;
  return (
    <Part title="Vergleiche die sechs Ziffern">
      Beim ersten Mal zeigen Mac und Kamera denselben Code. Stimmt er überein, bestätige ihn auf beiden.
      Später verbindet sich die Kamera ohne Code, und dieser Schritt ist nach ein paar Sekunden vorbei.
    </Part>
  );
}

function PairingSteps() {
  const steps: ReactNode[] = [
    'USB-Kabel abziehen und die Kamera einschalten.',
    <>
      <Key>DISP/BACK</Key> gedrückt halten, bis das Bluetooth-Menü erscheint. <Key>Bluetooth EIN/AUS</Key>{' '}
      muss auf EIN stehen.
    </>,
    <>
      <Key>KOPPLUNG</Key> wählen und <Key>MENU/OK</Key> drücken. War die Kamera schon einmal mit diesem Mac
      verbunden, genügt es, sie einzuschalten.
    </>,
  ];
  return (
    <ol className="flex flex-col gap-4">
      {steps.map((step, index) => (
        <li key={index} className="flex items-baseline gap-5 text-md">
          <span className="w-3 shrink-0 text-faint">{index + 1}</span>
          <span className="max-w-[60ch] text-dim">{step}</span>
        </li>
      ))}
    </ol>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <span className="font-medium text-chalk">{children}</span>;
}

function Found({ cameras, onConnect }: { cameras: BluetoothFinding[]; onConnect: (id: string) => void }) {
  if (cameras.length === 0)
    return (
      <Note>
        Keine Kamera gefunden. Steht an der Kamera KOPPLUNG auf dem Bildschirm? Ist sie gerade mit dem Telefon
        verbunden, schalte dort Bluetooth kurz aus.
      </Note>
    );
  return (
    <ul className="flex w-full max-w-[560px] flex-col gap-2" aria-label="Gefundene Kameras">
      {cameras.map((camera) => (
        <li key={camera.id} className="flex items-center justify-between">
          <span className="text-md font-medium text-chalk">
            {camera.model.startsWith('Fujifilm') ? camera.model : `Fujifilm ${camera.model}`}
          </span>
          <Button
            onClick={() => {
              onConnect(camera.id);
            }}
          >
            Verbinden
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Interrupted({ operation }: { operation: PendingOperation }) {
  return (
    <Note>
      {operation.target} wurde unterbrochen. Nach dem Verbinden kannst du das Backup von davor zurückspielen.
    </Note>
  );
}

const RUN = ['Sichern', 'Übertragen', 'Prüfen'] as const;
const RUN_INDEX: Record<BluetoothStep, number> = { backup: 0, write: 1, verify: 2 };

function Running({ step }: { step: BluetoothStep }) {
  return (
    <div className="flex flex-col gap-3">
      <Steps labels={RUN} states={statesAt(RUN.length, RUN_INDEX[step])} />
      <p className="text-base text-dim">Kamera eingeschaltet lassen und nicht bedienen.</p>
    </div>
  );
}

function Power({ power }: { power: BluetoothStatus['power'] }) {
  if (power === 'denied')
    return (
      <Part title="FUREZ darf Bluetooth nicht benutzen">
        Erlaube es in den Systemeinstellungen unter Datenschutz & Sicherheit › Bluetooth und starte FUREZ neu.
      </Part>
    );
  if (power === 'unknown')
    return (
      <Part title="Bluetooth startet">
        Fragt macOS, ob FUREZ Bluetooth verwenden darf, wähle „Erlauben“. Es geht dann von selbst weiter.
      </Part>
    );
  return (
    <Part title={power === 'off' ? 'Bluetooth ist ausgeschaltet' : 'Dieser Mac hat kein Bluetooth'}>
      {power === 'off'
        ? 'Schalte es im Kontrollzentrum des Mac ein. Es geht dann von selbst weiter.'
        : 'Rezepte gehen über das Kabel in die Kamera.'}
    </Part>
  );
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
                Erneut lesen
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
