import { useEffect, useRef, useState } from 'react';
import type { AppError, WirelessView } from '../../shared/api';
import { attempt, messageOf } from '../lib/api';
import { useStrings } from '../lib/language';
import { useUi } from '../lib/store';
import { Note, statesAt, Steps } from './Flow';
import { Marked } from './Marked';
import { Button, Crossfade } from './ui';

/*
 * The way to the camera's photos without a cable: what it needs, one press, and then three steps the camera and the
 * Mac do by themselves. Says before it starts that the Mac leaves the internet for that time.
 */

const STEP_AT = { bluetooth: 0, network: 1, permit: 1, camera: 2, confirm: 2 } as const;

export function WithoutCable({ view }: { view: WirelessView }) {
  const t = useStrings();
  const words = t.shots.withoutCable;
  const go = useUi((state) => state.go);
  const [error, setError] = useState<AppError>();
  const { stage } = view;
  const isUnderWay = stage !== 'closed' && stage !== 'open';

  const connect = async (): Promise<void> => {
    setError(undefined);
    const reply = await attempt('wireless.open');
    if (!reply.ok) setError(reply.error);
  };
  const isUnknown = error?.kind === 'NOT_PAIRED';
  const ended = view.ended === 'rest' ? words.rest : view.ended === 'lost' ? words.lost : undefined;

  return (
    <div className="scroll-area flex-1">
      <Crossfade id={isUnderWay ? 'way' : 'start'}>
        <section className="page flex max-w-[790px] flex-col items-start gap-8 pt-8 pb-16" aria-live="polite">
          <div className="flex flex-col gap-2">
            <h2 className="text-lg font-medium text-chalk">{words.title}</h2>
            <p className="max-w-[60ch] text-md text-dim">{words.text}</p>
          </div>
          {isUnderWay ? (
            <>
              <Steps
                labels={[words.stages.bluetooth, words.stages.network, words.stages.camera]}
                states={statesAt(3, STEP_AT[stage])}
              />
              <p className="min-h-[3lh] max-w-[60ch] text-md text-dim">
                {stage === 'confirm' ? (
                  <Marked text={words.confirm} />
                ) : stage === 'permit' ? (
                  <Marked text={words.permit} />
                ) : stage === 'bluetooth' ? (
                  words.waking
                ) : stage === 'network' ? (
                  words.joining
                ) : (
                  words.asking
                )}
              </p>
              <Button onClick={() => void attempt('wireless.close')}>{t.common.cancel}</Button>
            </>
          ) : (
            <>
              {error ? (
                <Note tone="warn">{messageOf(error)}</Note>
              ) : (
                ended && <Note tone={view.ended === 'lost' ? 'warn' : 'plain'}>{ended}</Note>
              )}
              <ol className="flex flex-col gap-4">
                {words.steps.map((step, index) => (
                  <li key={step} className="flex items-baseline gap-5 text-md">
                    <span className="w-3 shrink-0 text-faint">{index + 1}</span>
                    <span className="max-w-[60ch] text-dim">{step}</span>
                  </li>
                ))}
              </ol>
              <div className="flex gap-3">
                <Button tone={isUnknown ? 'plain' : 'primary'} onClick={() => void connect()}>
                  {words.connect}
                </Button>
                {isUnknown && (
                  <Button
                    tone="primary"
                    onClick={() => {
                      go('bluetooth');
                    }}
                  >
                    {words.setUp}
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
      </Crossfade>
    </div>
  );
}

/** The end of the list as far as it has been read. Coming near it reads on. */
export function Older({ onReach }: { onReach: () => void }) {
  const { older } = useStrings().shots.withoutCable;
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const end = line.current;
    if (!end) return;
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onReach();
      },
      { root: end.closest('.scroll-area'), rootMargin: '0px 0px 600px 0px' },
    );
    seen.observe(end);
    return () => {
      seen.disconnect();
    };
  }, [onReach]);
  return (
    <p ref={line} className="animate-breathe text-base text-dim">
      {older}
    </p>
  );
}
