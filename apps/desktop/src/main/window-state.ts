import { readFileSync, writeFileSync } from 'node:fs';
import { screen, type BrowserWindow, type Rectangle } from 'electron';

/** Below this the editor's two columns no longer fit side by side without scrolling. */
export const MIN_WINDOW = { minWidth: 1040, minHeight: 680 } as const;
/** A first start opens this large, or 90 % of the screen if that is smaller. */
const PREFERRED = { width: 1680, height: 1050 };
const SHARE_OF_SCREEN = 0.9;

interface Saved {
  bounds: Rectangle;
  maximized: boolean;
}

function isRectangle(value: unknown): value is Rectangle {
  if (typeof value !== 'object' || value === null) return false;
  const rect = value as Record<string, unknown>;
  return ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rect[key]));
}

function read(file: string): Saved | undefined {
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof data !== 'object' || data === null) return undefined;
    const { bounds, maximized } = data as Record<string, unknown>;
    return isRectangle(bounds) ? { bounds, maximized: maximized === true } : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the title bar of `bounds` lies on a screen that is connected now, so the window can be grabbed. */
function reachable(bounds: Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea: area }) => {
    const left = Math.max(bounds.x, area.x);
    const right = Math.min(bounds.x + bounds.width, area.x + area.width);
    const top = bounds.y;
    return right - left >= 120 && top >= area.y && top < area.y + area.height - 40;
  });
}

/** Where the window opens: where it was last closed, or large and centred on the main screen the first time. */
export function initialWindow(file: string): { bounds: Partial<Rectangle>; maximized: boolean } {
  const saved = read(file);
  if (saved && reachable(saved.bounds)) {
    const { bounds } = saved;
    return {
      bounds: {
        ...bounds,
        width: Math.max(MIN_WINDOW.minWidth, bounds.width),
        height: Math.max(MIN_WINDOW.minHeight, bounds.height),
      },
      maximized: saved.maximized,
    };
  }
  const area = screen.getPrimaryDisplay().workArea;
  const fit = (preferred: number, available: number, minimum: number): number =>
    Math.max(minimum, Math.min(preferred, Math.round(available * SHARE_OF_SCREEN)));
  return {
    bounds: {
      width: fit(PREFERRED.width, area.width, MIN_WINDOW.minWidth),
      height: fit(PREFERRED.height, area.height, MIN_WINDOW.minHeight),
    },
    maximized: false,
  };
}

/** Remembers size and place when the window closes. */
export function rememberWindow(window: BrowserWindow, file: string): void {
  window.on('close', () => {
    const saved: Saved = { bounds: window.getNormalBounds(), maximized: window.isMaximized() };
    try {
      writeFileSync(file, JSON.stringify(saved));
    } catch {
      // Not remembering the window is no reason to stop closing it.
    }
  });
}
