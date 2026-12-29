import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useStrings } from '../lib/language';
import { lchOf, rgbOfLch, withinGamut, type Lch } from '../lib/oklch';
import type { Rgb } from '../lib/preview';
import { css } from '../lib/signature';
import { Icon } from './icons';
import { IconButton } from './ui';

/*
 * Picking one colour, in OKLCH: a field for how colourful (across) and how light (up), a strip for the hue, and the
 * values to type: hex and 0–255 per channel. Equal moves in the field are equal changes to the eye, for dark colours
 * too; what a screen cannot show is drawn faint, and the handle stops at its edge. Where the system offers it, a
 * pipette takes a colour from anywhere on the screen, from a photo in Preview for instance.
 */

/** Chroma at the right edge of the field: every colour a screen shows fits, the most vivid blue included. */
const CHROMA = 0.32;
/**
 * Turning the hue of a near-grey changes nothing anyone could see. The strip therefore gives such a colour this much
 * chroma, a faint but visible tint, so choosing a hue for the shadows does what it promises.
 */
const TINT = 0.03;
/** Size of the drawn field in canvas pixels, about the box at twice its size; the browser scales the rest. */
const FIELD_W = 640;
const FIELD_H = 192;
/** Rows looked at per pixel row, so the edge of the screen's colours is drawn smooth, not in steps. */
const SUBROWS = 4;
/** How strong what a screen cannot show is drawn: a faint continuation, clearly out of reach. */
const BEYOND = 0.18;

const byte = (channel: number): number => Math.round(Math.min(1, Math.max(0, channel)) * 255);
export const hexOf = (rgb: Rgb): string =>
  `#${rgb.map((channel) => byte(channel).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
function parseHex(text: string): Rgb | undefined {
  const match = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.trim());
  if (!match?.[1]) return undefined;
  const digits = match[1].length === 3 ? match[1].replace(/./g, '$&$&') : match[1];
  return [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16) / 255) as unknown as Rgb;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const same = (a: Rgb, b: Rgb): boolean => a.every((channel, index) => byte(channel) === byte(b[index] ?? 0));
/** How far apart two hues are, the short way round. */
const hueGap = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

/** The hues as the strip shows them: all equally light and colourful, so none stands out. */
const STRIP = Array.from({ length: 13 }, (_, step) => {
  const h = step * 30;
  return `${hexOf(rgbOfLch(withinGamut({ l: 0.72, c: 0.14, h })))} ${((h / 360) * 100).toFixed(2)}%`;
}).join(', ');
const stripColour = (h: number): string => css(rgbOfLch(withinGamut({ l: 0.72, c: 0.14, h })));

/** Paints the field for one hue: lightness up, chroma across, what a screen cannot show faint. */
function paint(canvas: HTMLCanvasElement, h: number): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = context.createImageData(FIELD_W, FIELD_H);
  const data = image.data;
  const step = CHROMA / FIELD_W;
  for (let y = 0; y < FIELD_H; y++) {
    const l = 1 - (y + 0.5) / FIELD_H;
    // Per row the edge of the screen's colours lies at one chroma, found once for a few rows within the pixel row.
    const edges = Array.from(
      { length: SUBROWS },
      (_, sub) => withinGamut({ l: 1 - (y + (sub + 0.5) / SUBROWS) / FIELD_H, c: CHROMA, h }).c,
    );
    const edge = withinGamut({ l, c: CHROMA, h }).c;
    for (let x = 0; x < FIELD_W; x++) {
      const from = x * step;
      // How much of the pixel lies inside, averaged over its rows: smooth along steep and shallow edges alike.
      const inside = edges.reduce((sum, at) => sum + clamp01((at - from) / step), 0) / SUBROWS;
      const [r, g, b] = rgbOfLch({ l, c: Math.min(from + step / 2, edge), h });
      const at = (y * FIELD_W + x) * 4;
      data[at] = byte(r);
      data[at + 1] = byte(g);
      data[at + 2] = byte(b);
      data[at + 3] = Math.round(255 * (BEYOND + (1 - BEYOND) * inside));
    }
  }
  context.putImageData(image, 0, 0);
}

interface EyeDropperResult {
  sRGBHex: string;
}
type EyeDropperConstructor = new () => { open: () => Promise<EyeDropperResult> };
const EyeDropper = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;

export function ColourPad({
  value,
  reached,
  onChange,
}: {
  value: Rgb;
  /** What the recipe actually gives, drawn as a second, hollow mark, so the gap to the wish can be seen. */
  reached?: Rgb;
  onChange: (rgb: Rgb) => void;
}) {
  const t = useStrings();
  // Kept as asked for, not as shown: the hue survives a pass through grey, and the chroma a pass through a hue
  // where the screen has less of it.
  const [lch, setLch] = useState<Lch>(() => lchOf(value));
  const shown = useRef<Rgb>(value);
  useEffect(() => {
    if (!same(value, shown.current)) {
      shown.current = value;
      setLch((current) => lchOf(value, current.h));
    }
  }, [value]);

  const emit = (next: Lch): void => {
    setLch(next);
    const rgb = rgbOfLch(withinGamut(next));
    shown.current = rgb;
    onChange(rgb);
  };
  const emitRgb = (rgb: Rgb): void => {
    shown.current = rgb;
    setLch((current) => lchOf(rgb, current.h));
    onChange(rgb);
  };

  const field = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const hue = Math.round(lch.h * 2) / 2;
  useEffect(() => {
    if (canvas.current) paint(canvas.current, hue);
  }, [hue]);

  const toField = (l: number, c: number): void => {
    emit(withinGamut({ l: clamp01(l), c: Math.min(CHROMA, Math.max(0, c)), h: lch.h }));
  };
  const toHue = (h: number): void => {
    const tinted = lch.c < TINT && lch.l > 0.04 && lch.l < 0.98;
    emit({ ...lch, h: (h + 360) % 360, c: tinted ? TINT : lch.c });
  };
  const fromField = (event: PointerEvent): void => {
    const rect = field.current?.getBoundingClientRect();
    if (!rect) return;
    toField(
      1 - (event.clientY - rect.top) / rect.height,
      ((event.clientX - rect.left) / rect.width) * CHROMA,
    );
  };
  const fromStrip = (event: PointerEvent): void => {
    const rect = strip.current?.getBoundingClientRect();
    if (!rect) return;
    toHue(clamp01((event.clientX - rect.left) / rect.width) * 359.9);
  };
  const step = (event: KeyboardEvent): number => (event.shiftKey ? 5 : 1);

  const wish = withinGamut(lch);
  const current = rgbOfLch(wish);
  const there = reached ? lchOf(reached, lch.h) : undefined;
  // Only drawn apart from the wish when it is apart: otherwise the two marks sit on each other.
  const apart =
    there !== undefined &&
    (Math.abs(there.c - wish.c) / CHROMA > 0.012 || Math.abs(there.l - wish.l) > 0.012);
  const hueApart = there !== undefined && there.c > 0.02 && hueGap(there.h, wish.h) > 2;
  const pick = async (): Promise<void> => {
    if (!EyeDropper) return;
    try {
      const result = await new EyeDropper().open();
      const rgb = parseHex(result.sRGBHex);
      if (rgb) emitRgb(rgb);
    } catch {
      // Escape: nothing picked.
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={field}
        role="slider"
        tabIndex={0}
        aria-label={t.signature.field}
        aria-valuetext={t.signature.fieldValue(Math.round((wish.c / CHROMA) * 100), Math.round(wish.l * 100))}
        aria-valuenow={Math.round(wish.l * 100)}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          fromField(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) fromField(event);
        }}
        onKeyDown={(event) => {
          const move: Partial<Record<string, { l: number; c: number }>> = {
            ArrowRight: { l: 0, c: 0.004 },
            ArrowLeft: { l: 0, c: -0.004 },
            ArrowUp: { l: 0.01, c: 0 },
            ArrowDown: { l: -0.01, c: 0 },
          };
          const by = move[event.key];
          if (!by) return;
          event.preventDefault();
          toField(wish.l + by.l * step(event), wish.c + by.c * step(event));
        }}
        className="relative h-40 cursor-crosshair touch-none overflow-hidden rounded-xs bg-raised"
      >
        <canvas
          ref={canvas}
          width={FIELD_W}
          height={FIELD_H}
          aria-hidden
          className="absolute inset-0 size-full"
        />
        {apart && (
          <span
            aria-hidden
            className="pointer-events-none absolute size-3 -translate-x-1/2 translate-y-1/2 rounded-full border border-white/85 shadow-[0_0_0_1px_rgb(0_0_0/0.45)] "
            style={{ left: `${Math.min(1, there.c / CHROMA) * 100}%`, bottom: `${there.l * 100}%` }}
          />
        )}
        <span
          aria-hidden
          className="pointer-events-none absolute size-3.5 -translate-x-1/2 translate-y-1/2 rounded-full border-[1.5px] border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_1px_4px_rgb(0_0_0/0.4)]"
          style={{
            left: `${(wish.c / CHROMA) * 100}%`,
            bottom: `${wish.l * 100}%`,
            backgroundColor: css(current),
          }}
        />
      </div>
      <div
        ref={strip}
        role="slider"
        tabIndex={0}
        aria-label={t.signature.hue}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(lch.h)}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          fromStrip(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) fromStrip(event);
        }}
        onKeyDown={(event) => {
          const turns: Partial<Record<string, number>> = {
            ArrowRight: 2,
            ArrowUp: 2,
            ArrowLeft: -2,
            ArrowDown: -2,
          };
          const turn = turns[event.key];
          if (!turn) return;
          event.preventDefault();
          toHue(lch.h + turn * step(event));
        }}
        className="relative h-3 cursor-ew-resize touch-none rounded-full"
        style={{ background: `linear-gradient(to right, ${STRIP})` }}
      >
        {hueApart && (
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 size-3 -translate-1/2 rounded-full border border-white/85 shadow-[0_0_0_1px_rgb(0_0_0/0.45)] "
            style={{ left: `${(there.h / 360) * 100}%` }}
          />
        )}
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 size-3.5 -translate-1/2 rounded-full border-[1.5px] border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_1px_4px_rgb(0_0_0/0.4)]"
          style={{ left: `${(lch.h / 360) * 100}%`, backgroundColor: stripColour(lch.h) }}
        />
      </div>
      {reached && (
        <span className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-faint">
          <span className="flex items-center gap-2">
            <span aria-hidden className="size-2.5 rounded-full border-[1.5px] border-white bg-white/40" />
            {t.signature.wish}
          </span>
          <span className="flex items-center gap-2">
            <span aria-hidden className="size-2.5 rounded-full border border-white/85" />
            {t.signature.reached}
          </span>
        </span>
      )}
      <Values rgb={current} onChange={emitRgb} onPick={EyeDropper ? () => void pick() : undefined} />
    </div>
  );
}

/** The colour as numbers to read and type: hex, then red, green and blue from 0 to 255. */
function Values({ rgb, onChange, onPick }: { rgb: Rgb; onChange: (rgb: Rgb) => void; onPick?: () => void }) {
  const t = useStrings();
  const hex = hexOf(rgb);
  const [text, setText] = useState(hex);
  const [editing, setEditing] = useState(false);
  const commitHex = (): void => {
    setEditing(false);
    const parsed = parseHex(text);
    if (parsed && !same(parsed, rgb)) onChange(parsed);
    else setText(hex);
  };
  const channel = (index: 0 | 1 | 2, label: string, name: string) => (
    <label className="flex items-center gap-2">
      <span className="text-base text-faint">{label}</span>
      <input
        type="number"
        min={0}
        max={255}
        value={byte(rgb[index])}
        aria-label={t.signature.channel(name)}
        onChange={(event) => {
          const number = Number(event.target.value);
          if (!Number.isFinite(number)) return;
          const next = [...rgb] as [number, number, number];
          next[index] = Math.min(255, Math.max(0, Math.round(number))) / 255;
          onChange(next);
        }}
        className="field w-10 [appearance:textfield] text-center [&::-webkit-inner-spin-button]:appearance-none"
      />
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <input
        value={editing ? text : hex}
        aria-label={t.signature.hex}
        spellCheck={false}
        maxLength={7}
        onFocus={() => {
          setText(hex);
          setEditing(true);
        }}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onBlur={commitHex}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            // Escape here only undoes the typing; it should not also close the panel around it.
            event.stopPropagation();
            setText(hex);
            setEditing(false);
          }
        }}
        className="field w-[5.4rem]"
      />
      {channel(0, 'R', t.recipe.red)}
      {channel(1, 'G', t.recipe.green)}
      {channel(2, 'B', t.recipe.blue)}
      {onPick && (
        <IconButton label={t.signature.pick} className="-mr-2 ml-auto" onClick={onPick}>
          <Icon name="pipette" />
        </IconButton>
      )}
    </div>
  );
}
