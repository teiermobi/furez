import { memo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { formatSigned } from '@frs/domain';
import { useStrings } from '../lib/language';

interface Props {
  red: number;
  blue: number;
  onChange: (red: number, blue: number) => void;
}

const RANGE = 9;
const CELLS = RANGE * 2 + 1;
const SIZE = 190;
const PITCH = SIZE / CELLS;
const centre = (cell: number): number => (cell + 0.5) * PITCH;

/** One dot per step, the two axes a little brighter. */
const Dots = memo(function Dots() {
  return (
    <svg aria-hidden viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 size-full">
      {Array.from({ length: CELLS * CELLS }, (_, index) => {
        const x = index % CELLS;
        const y = Math.floor(index / CELLS);
        const axis = x === RANGE || y === RANGE;
        return (
          <circle
            key={index}
            cx={centre(x)}
            cy={centre(y)}
            r={axis ? 1 : 0.7}
            className={axis ? 'fill-faint' : 'fill-line-strong'}
          />
        );
      })}
    </svg>
  );
});

/** The white balance shift grid of the camera: red to the right, blue upwards, −9 to +9 each. */
export function WbGrid({ red, blue, onChange }: Props) {
  const t = useStrings();
  const area = useRef<HTMLDivElement>(null);
  const pick = (event: PointerEvent<HTMLDivElement>): void => {
    const rect = area.current?.getBoundingClientRect();
    if (!rect) return;
    const x = Math.round((event.clientX - rect.left) / PITCH - 0.5) - RANGE;
    const y = RANGE - Math.round((event.clientY - rect.top) / PITCH - 0.5);
    const nextRed = Math.max(-RANGE, Math.min(RANGE, x));
    const nextBlue = Math.max(-RANGE, Math.min(RANGE, y));
    if (nextRed !== red || nextBlue !== blue) onChange(nextRed, nextBlue);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>): void => {
    const moves: Record<string, [number, number]> = {
      ArrowRight: [1, 0],
      ArrowLeft: [-1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    onChange(
      Math.max(-RANGE, Math.min(RANGE, red + move[0])),
      Math.max(-RANGE, Math.min(RANGE, blue + move[1])),
    );
  };
  return (
    <div className="flex items-center gap-8">
      <div
        ref={area}
        role="group"
        tabIndex={0}
        aria-label={t.recipe.shiftLabel(formatSigned(red, t), formatSigned(blue, t))}
        onKeyDown={keys}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pick(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) pick(event);
        }}
        className="relative shrink-0 cursor-crosshair touch-none"
        style={{ width: SIZE, height: SIZE }}
      >
        <Dots />
        <span
          className="absolute size-3 -translate-1/2 rounded-full bg-accent"
          style={{ left: centre(red + RANGE), top: centre(RANGE - blue) }}
        />
      </div>
      <dl className="grid grid-cols-[auto_auto] items-baseline gap-x-5 gap-y-2 text-base">
        <dt className="text-plain">{t.recipe.red}</dt>
        <dd className={`text-right ${red === 0 ? 'text-faint' : 'text-chalk'}`}>{formatSigned(red, t)}</dd>
        <dt className="text-plain">{t.recipe.blue}</dt>
        <dd className={`text-right ${blue === 0 ? 'text-faint' : 'text-chalk'}`}>{formatSigned(blue, t)}</dd>
      </dl>
    </div>
  );
}
