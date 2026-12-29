import { useEffect, useState, type ReactNode } from 'react';
import type { Strings } from '../../shared/i18n';
import { useStrings } from '../lib/language';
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
function guideSteps({ guide }: Strings, version: string, from: string | undefined): GuideStep[] {
  const update = from !== undefined && from !== version;
  const verb = update ? guide.update : guide.install;
  return [
    { title: guide.card.title, text: guide.card.text },
    {
      title: guide.dials.title,
      text: guide.dials.text,
      screen: (
        <CameraScreen
          title={guide.dials.screen}
          line={guide.version(version)}
          text={guide.dials.screenText}
          keys={[{ key: 'MENU/OK', does: guide.dials.key, main: true }]}
        />
      ),
    },
    {
      title: guide.check.title,
      text: update ? guide.check.textUpdate : guide.check.text,
      screen: (
        <CameraScreen
          title={update ? guide.check.screenUpdate : guide.check.screen}
          line={update ? guide.fromTo(from, version) : guide.version(version)}
          text={guide.check.screenText}
          keys={[
            { key: 'MENU/OK', does: verb, main: true },
            ...(update ? [{ key: guide.joystick, does: guide.remove }] : []),
          ]}
        />
      ),
    },
    {
      title: guide.go.title(verb),
      text: guide.go.text,
      screen: (
        <CameraScreen title={guide.go.screen} line={guide.version(version)} text={guide.go.screenText} />
      ),
    },
    { title: guide.start.title, text: guide.start.text },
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
  const t = useStrings();
  const [at, setAt] = useState(0);
  const steps = guideSteps(t, version, from);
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
      <ol className="flex gap-2" aria-label={t.guide.label}>
        {steps.map((entry, index) => (
          <li key={entry.title} className="flex-1">
            <button
              type="button"
              aria-label={t.guide.step(index + 1, entry.title)}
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
            <p className="text-base text-faint">{t.guide.at(at + 1, steps.length)}</p>
            <h2 className="text-xl font-medium text-balance text-chalk">{step?.title}</h2>
            <p className="max-w-[48ch] text-md text-dim">{step?.text}</p>
          </div>
          {step?.screen && (
            <div className="flex max-w-[390px] flex-col gap-3">
              {step.screen}
              <p className="text-sm text-faint">{t.guide.shows}</p>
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
            {t.common.back}
          </Button>
          <Button
            tone="primary"
            className="ml-auto"
            onClick={() => {
              if (last) onDone();
              else setAt(at + 1);
            }}
          >
            {last ? t.guide.finish : t.common.next}
          </Button>
        </div>
        <p className="max-w-[80ch] text-sm text-dim">{t.guide.trouble}</p>
      </footer>
    </div>
  );
}
