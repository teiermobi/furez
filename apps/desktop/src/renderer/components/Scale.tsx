import { useRef, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';
import { formatSigned } from '@frs/domain';
import { useStrings } from '../lib/language';
import { Ticks } from './Ticks';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  /** Shown instead of the value while disabled ("set by D range priority"). */
  disabledHint?: string;
  format?: (value: number) => string;
}

/** More ticks than this read as a grey bar; then only every n-th step has one. */
const MOST_TICKS = 40;
const THINNING = [1, 2, 5, 10, 20, 50] as const;

/**
 * A setting between two ends, set like the exposure on the camera: a needle on a row of thin ticks. Click or drag it,
 * swipe sideways, or use the arrow keys. It stands on the camera's steps, never in between.
 */
export function Scale({ label, value, min, max, step, onChange, disabled, disabledHint, format }: Props) {
  const t = useStrings();
  const read = format ?? ((at: number) => formatSigned(at, t));
  const steps = Math.round((max - min) / step);
  const index = Math.round((value - min) / step);
  const track = useRef<HTMLDivElement>(null);
  const wheel = useRef(0);
  const thin = THINNING.find((every) => steps % every === 0 && steps / every <= MOST_TICKS) ?? 1;

  const commit = (at: number): void => {
    const clamped = Math.min(steps, Math.max(0, at));
    const next = Math.round((min + clamped * step) * 100) / 100;
    if (next !== value) onChange(next);
  };
  const follow = (event: PointerEvent): void => {
    const box = track.current?.getBoundingClientRect();
    if (box && box.width > 0) commit(Math.round(((event.clientX - box.left) / box.width) * steps));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (disabled) return;
    const moves: Record<string, number> = {
      ArrowRight: 1,
      ArrowUp: 1,
      ArrowLeft: -1,
      ArrowDown: -1,
      PageUp: 2,
      PageDown: -2,
    };
    if (event.key in moves) {
      event.preventDefault();
      commit(index + (moves[event.key] ?? 0));
    } else if (event.key === 'Home') {
      event.preventDefault();
      commit(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      commit(steps);
    } else if (event.key === '0' && min <= 0 && max >= 0) {
      commit(Math.round(-min / step));
    }
  };
  // Only a sideways swipe (or Shift and the wheel) moves the needle. Scrolling up and down belongs to the page,
  // even when the pointer passes over a scale on its way.
  const onWheel = (event: WheelEvent<HTMLDivElement>): void => {
    if (disabled) return;
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.5) {
      wheel.current = 0;
      return;
    }
    wheel.current += event.deltaX;
    if (Math.abs(wheel.current) >= 24) {
      commit(index + Math.sign(wheel.current));
      wheel.current = 0;
    }
  };

  return (
    <div
      className={`group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 transition-opacity @min-[490px]:grid-cols-[11rem_minmax(0,1fr)_4.75rem] ${disabled ? 'opacity-45' : ''}`}
    >
      <span className="text-base text-plain">{label}</span>
      {/* The needle can stand at both ends without being cut, and is easy to catch above and below. */}
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={disabled && disabledHint ? disabledHint : read(value)}
        aria-disabled={disabled}
        onPointerDown={(event) => {
          if (disabled) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          follow(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event);
        }}
        onKeyDown={onKeyDown}
        onWheel={onWheel}
        className={`order-last col-span-2 touch-none py-2 @min-[490px]:order-none @min-[490px]:col-span-1 ${disabled ? 'cursor-not-allowed' : 'cursor-ew-resize'}`}
      >
        <div ref={track}>
          <Ticks
            steps={steps / thin}
            at={index / steps}
            {...(min < 0 && max > 0 ? { zero: -min / (max - min) } : {})}
            {...(thin > 1 ? { strongEvery: 5 } : {})}
          />
        </div>
      </div>
      <span
        className={`text-right text-base whitespace-nowrap transition-colors group-focus-within:text-accent ${value === 0 ? 'text-faint' : 'text-chalk'}`}
      >
        {disabled && disabledHint ? <span className="text-xs text-faint">{disabledHint}</span> : read(value)}
      </span>
    </div>
  );
}
