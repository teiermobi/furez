import type { ReactNode } from 'react';
import { useStrings } from '../lib/language';
import { Icon } from './icons';

/*
 * The parts every guarded flow of the app is made of (writing a recipe, putting the interface on a card, the first
 * use of Bluetooth): the line of steps, what came of it, and notes. One look for all of them.
 */

export type StepState = 'waiting' | 'active' | 'done' | 'failed';

/** The states of `count` steps while the one at `active` runs. */
export function statesAt(count: number, active: number): StepState[] {
  return Array.from({ length: count }, (_, index) =>
    index < active ? 'done' : index === active ? 'active' : 'waiting',
  );
}

const WORDS: Record<StepState, string> = {
  waiting: 'text-faint',
  active: 'font-medium text-chalk',
  done: 'text-dim',
  failed: 'text-warn',
};

/** The steps as a line of words: a check before what is done, the mark at the one that runs, softly breathing. */
export function Steps({ labels, states }: { labels: readonly string[]; states: readonly StepState[] }) {
  const t = useStrings();
  return (
    <ol className="flex flex-wrap items-center gap-x-8 gap-y-2" aria-label={t.write.stepsLabel}>
      {labels.map((label, index) => {
        const state = states[index] ?? 'waiting';
        return (
          <li
            key={label}
            className={`relative flex items-center gap-2 text-base transition-colors ${WORDS[state]} ${state === 'active' ? 'pl-[11px]' : ''}`}
            aria-current={state === 'active' ? 'step' : undefined}
          >
            {state === 'active' && (
              <span
                aria-hidden
                className="absolute top-1/2 left-0 h-4 w-[2.5px] -translate-y-1/2 animate-breathe bg-accent"
              />
            )}
            {state === 'done' && <Icon name="check" size={16} className="text-accent" />}
            {state === 'failed' && <Icon name="close" size={16} />}
            {label}
          </li>
        );
      })}
    </ol>
  );
}

/** How it ended, as large as the camera says it. */
export function Outcome({
  tone,
  title,
  children,
}: {
  tone: 'good' | 'bad';
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className={`text-lg font-medium ${tone === 'good' ? 'text-chalk' : 'text-warn'}`}>{title}</p>
      <p className="max-w-[62ch] text-base text-dim">{children}</p>
    </div>
  );
}

/** A sentence beside the matter; as a warning it takes the warning colour. */
export function Note({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'warn' }) {
  return <p className={`max-w-[72ch] text-base ${tone === 'warn' ? 'text-warn' : 'text-dim'}`}>{children}</p>;
}

/** Something is being read; it takes a moment. */
export function Waiting({ children }: { children: ReactNode }) {
  return <p className="animate-breathe text-base text-dim">{children}</p>;
}
