import { useRef, useState, type PointerEvent } from 'react';
import type { RecipeSettings } from '@frs/domain';
import { useStrings } from '../lib/language';
import { detailSpan, type PhotoView } from '../lib/photo';
import { Choice } from './Choice';
import { FilmFrame } from './FilmFrame';
import { SampleSwitch } from './SampleSwitch';
import { Crossfade } from './ui';

const MODES = ['whole', 'detail'] as const;
type Mode = (typeof MODES)[number];

/** A click moves less than this; more is a drag. */
const CLICK_SLOP_PX = 4;
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * The editor's preview: the whole photo, or a detail at least twice as close, where grain and fine texture show.
 * Click to look closer at that spot, drag to move around, click again to see it whole.
 */
export function Loupe({ settings, title }: { settings: RecipeSettings; title: string }) {
  const { photo } = useStrings();
  const frame = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>('whole');
  const [view, setView] = useState<PhotoView>({ zoom: 0, focus: { x: 0.5, y: 0.5 } });
  const drag = useRef<{ x: number; y: number; focus: PhotoView['focus']; moved: boolean } | undefined>(
    undefined,
  );

  const zoomTo = (next: Mode, focus = view.focus): void => {
    setMode(next);
    setView({ zoom: next === 'detail' ? 1 : 0, focus });
  };

  /** Keeps the detail inside the photo. */
  const within = (focus: PhotoView['focus']): PhotoView['focus'] => {
    const box = frame.current?.getBoundingClientRect();
    const span = detailSpan((box?.width ?? 0) * window.devicePixelRatio);
    return { x: clamp(focus.x, span / 2, 1 - span / 2), y: clamp(focus.y, span / 2, 1 - span / 2) };
  };

  const down = (event: PointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, focus: view.focus, moved: false };
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const start = drag.current;
    const box = frame.current?.getBoundingClientRect();
    if (!start || !box || mode !== 'detail') return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > CLICK_SLOP_PX) start.moved = true;
    if (!start.moved) return;
    // The detail shows `span` of the photo across the frame: a drag of the whole frame moves it by that much.
    const span = detailSpan(box.width * window.devicePixelRatio);
    setView({
      zoom: 1,
      focus: within({
        x: start.focus.x - (dx / box.width) * span,
        y: start.focus.y - (dy / box.height) * span,
      }),
    });
  };
  const up = (event: PointerEvent<HTMLDivElement>): void => {
    const start = drag.current;
    drag.current = undefined;
    const box = frame.current?.getBoundingClientRect();
    if (!start || start.moved || !box) return;
    if (mode === 'detail') {
      zoomTo('whole');
      return;
    }
    // Look closer where the click landed.
    zoomTo(
      'detail',
      within({ x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }),
    );
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={frame}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          drag.current = undefined;
        }}
        className={`touch-none select-none ${mode === 'detail' ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
      >
        <Crossfade id={mode}>
          <FilmFrame settings={settings} title={title} view={view} className="block aspect-[3/2] w-full" />
        </Crossfade>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-8">
        <Choice
          label={photo.view}
          value={mode}
          options={MODES.map((value) => ({ value, label: photo[value] }))}
          onChange={(next) => {
            if (next !== mode) zoomTo(next);
          }}
        />
        <SampleSwitch />
      </div>
    </div>
  );
}
