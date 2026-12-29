import { useEffect, useState, type ReactNode } from 'react';
import { CameraScreen } from './CameraScreen';
import { Button, Crossfade } from './ui';

/*
 * The way through the camera, one step at a time and large enough to read with the camera in both hands. Names of
 * buttons and texts are the ones on the camera (its installer since 1.1.6).
 */

interface GuideStep {
  title: string;
  text: ReactNode;
  /** What the camera shows once the step is done. */
  screen?: ReactNode;
}

/** `from`: the version confirmed last time; the camera then speaks of updating instead of installing. */
function guideSteps(version: string, from: string | undefined): GuideStep[] {
  const update = from !== undefined && from !== version;
  const verb = update ? 'Aktualisieren' : 'Einbauen';
  return [
    {
      title: 'Karte in die Kamera',
      text: 'Kamera ausschalten und das USB-Kabel abziehen. Karte einlegen, dann den Akku kurz herausnehmen und wieder einsetzen. Er sollte voll sein.',
    },
    {
      title: 'Beide Einstellräder drücken und einschalten',
      text: 'Das vordere und das hintere Einstellrad hineindrücken und halten. Kamera einschalten, noch zwei Sekunden halten, dann loslassen.',
      screen: (
        <CameraScreen
          title="FUREZ einbauen"
          line={`Version ${version}`}
          text="Prüft zuerst nur den Speicher der Kamera."
          keys={[{ key: 'MENU/OK', does: 'Prüfen', main: true }]}
        />
      ),
    },
    {
      title: 'MENU/OK: Prüfen',
      text: update
        ? 'Die Kamera schaut nach, ob alles zusammenpasst. Dabei schreibt sie noch nichts. Steht danach „Alles eingebaut“ da, bist du schon fertig.'
        : 'Die Kamera schaut nach, ob alles zusammenpasst. Dabei schreibt sie noch nichts. War schon eine Version eingebaut, steht dort „Bereit zum Aktualisieren“ oder, wenn nichts zu tun ist, „Alles eingebaut“.',
      screen: (
        <CameraScreen
          title={update ? 'Bereit zum Aktualisieren' : 'Bereit'}
          line={update ? `Von ${from} auf ${version}` : `Version ${version}`}
          text="Schreibt in den Speicher der Kamera. Akku voll?"
          keys={[
            { key: 'MENU/OK', does: verb, main: true },
            ...(update ? [{ key: 'Joystick', does: 'Ausbauen' }] : []),
          ]}
        />
      ),
    },
    {
      title: `MENU/OK: ${verb}`,
      text: 'Erst jetzt schreibt die Kamera in ihren Speicher. Nicht ausschalten und nichts drücken, bis „Eingebaut“ dasteht.',
      screen: (
        <CameraScreen
          title="Eingebaut"
          line={`Version ${version}`}
          text="Ausschalten. Karte herausnehmen, Akku kurz raus, normal starten."
        />
      ),
    },
    {
      title: 'Ausschalten und normal starten',
      text: 'Kamera ausschalten, Karte herausnehmen, Akku kurz heraus und wieder hinein. Ab jetzt startet sie mit FUREZ, auch ohne Karte.',
    },
  ];
}

export function InterfaceGuide({
  version,
  from,
  onDone,
}: {
  version: string;
  from: string | undefined;
  onDone: () => void;
}) {
  const [at, setAt] = useState(0);
  const steps = guideSteps(version, from);
  const step = steps[at];
  const last = at === steps.length - 1;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const move = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (move !== 0) setAt((now) => Math.min(steps.length - 1, Math.max(0, now + move)));
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [steps.length]);

  return (
    <div className="flex min-h-full page max-w-[1080px] flex-col pt-2 pb-9">
      <ol className="flex gap-2" aria-label="Schritte an der Kamera">
        {steps.map((entry, index) => (
          <li key={entry.title} className="flex-1">
            <button
              type="button"
              aria-label={`Schritt ${index + 1}: ${entry.title}`}
              aria-current={index === at ? 'step' : undefined}
              onClick={() => {
                setAt(index);
              }}
              className="group flex h-6 w-full items-center"
            >
              <span
                className={`h-0.5 w-full transition-colors ${index === at ? 'bg-accent' : index < at ? 'bg-faint' : 'bg-line group-hover:bg-faint'}`}
              />
            </button>
          </li>
        ))}
      </ol>

      <Crossfade id={at} className="@container flex-1 content-center py-8">
        <section
          className="grid grid-cols-1 items-center gap-x-14 gap-y-10 @min-[800px]:grid-cols-[minmax(0,1fr)_minmax(0,390px)]"
          aria-live="polite"
        >
          <div className="flex flex-col gap-3">
            <p className="text-base text-faint">
              Schritt {at + 1} von {steps.length}
            </p>
            <h2 className="text-xl font-medium text-balance text-chalk">{step?.title}</h2>
            <p className="max-w-[48ch] text-md text-dim">{step?.text}</p>
          </div>
          {step?.screen && (
            <div className="flex max-w-[390px] flex-col gap-3">
              {step.screen}
              <p className="text-sm text-faint">Das steht dann auf der Kamera.</p>
            </div>
          )}
        </section>
      </Crossfade>

      <footer className="flex flex-col gap-6">
        <div className="flex items-center gap-2">
          <Button
            tone="quiet"
            className="-ml-3"
            disabled={at === 0}
            onClick={() => {
              setAt(at - 1);
            }}
          >
            Zurück
          </Button>
          <Button
            tone="primary"
            className="ml-auto"
            onClick={() => {
              if (last) onDone();
              else setAt(at + 1);
            }}
          >
            {last ? 'Fertig, FUREZ läuft' : 'Weiter'}
          </Button>
        </div>
        <p className="max-w-[80ch] text-sm text-dim">
          Steht auf der Kamera „Unbekannter Zustand“ oder „Fehler“ mit einer Nummer: nichts weiter drücken,
          ein Foto vom Bildschirm machen und erst nachfragen, bevor es weitergeht.
        </p>
      </footer>
    </div>
  );
}
