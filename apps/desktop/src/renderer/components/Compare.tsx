import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { RecipeSettings } from '@frs/domain';
import { useStrings } from '../lib/language';
import { FADING } from '../lib/motion';
import { FilmFrame } from './FilmFrame';
import { Icon } from './icons';

const within = (value: number): number => Math.min(100, Math.max(0, value));

/**
 * One photo, two recipes: what the camera does now on the left, what it will do on the right, split by a line you
 * can drag (or move with the arrow keys). Once the camera is written, `finished` fades the new look over the whole
 * photo.
 */
export function Compare({
  before,
  after,
  finished = false,
  className = '',
  label,
}: {
  before: RecipeSettings;
  after: RecipeSettings;
  finished?: boolean;
  className?: string;
  label: string;
}) {
  const t = useStrings();
  const box = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(50);

  const follow = (event: PointerEvent): void => {
    const rect = box.current?.getBoundingClientRect();
    if (rect && rect.width > 0) setSplit(within(((event.clientX - rect.left) / rect.width) * 100));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 25 : 5;
    const next =
      event.key === 'ArrowLeft'
        ? split - step
        : event.key === 'ArrowRight'
          ? split + step
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? 100
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setSplit(within(next));
  };

  return (
    <div
      ref={box}
      className={`photo relative touch-none bg-raised ${finished ? '' : 'cursor-ew-resize'} ${className}`}
      onPointerDown={(event) => {
        if (finished) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        follow(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event);
      }}
    >
      <FilmFrame
        settings={before}
        title={t.write.now}
        className="pointer-events-none absolute inset-0 block size-full"
      />
      <div className="pointer-events-none absolute inset-0" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
        <FilmFrame settings={after} title={t.write.after} className="absolute inset-0 block size-full" />
      </div>
      {!finished && (
        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(split)}
          aria-valuetext={t.write.compareValue}
          onKeyDown={onKeyDown}
          className="group absolute inset-y-0 z-10 w-0 outline-none"
          style={{ left: `${split}%` }}
        >
          <span className="absolute inset-y-0 -left-px w-0.5 bg-chalk" />
          <span className="absolute top-1/2 left-0 flex size-9 -translate-1/2 items-center justify-center rounded-full bg-chalk text-black group-focus-visible:bg-accent">
            <Icon name="sideways" size={20} line={1.8} />
          </span>
        </div>
      )}
      <AnimatePresence initial={false}>
        {finished && (
          <motion.div className="absolute inset-0" {...FADING}>
            <FilmFrame settings={after} title={t.write.now} className="absolute inset-0 block size-full" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
