import { memo, useEffect, useRef } from 'react';
import type { RecipeSettings } from '@frs/domain';
import { useStrings } from '../lib/language';
import { renderPhoto, type PhotoView, type SceneId } from '../lib/photo';
import { useUi } from '../lib/store';

interface Props {
  settings: RecipeSettings;
  className?: string;
  /** Hide the grain at thumbnail size, where it would only read as dirt. */
  grain?: boolean;
  title?: string;
  /** Zoom and focus for the detail view; the whole photo when left out. */
  view?: PhotoView;
  /** The photo to show it on; the one chosen for every preview when left out. */
  scene?: SceneId;
}

/** The sample photo seen through a recipe. 3:2, like the sensor. */
export const FilmFrame = memo(function FilmFrame({
  settings,
  className = '',
  grain = true,
  title,
  view,
  scene,
}: Props) {
  const t = useStrings();
  const canvas = useRef<HTMLCanvasElement>(null);
  const chosen = useUi((state) => state.sample);
  const sample = scene ?? chosen;
  const latest = useRef({ settings, grain, sample, view });

  // Keep the drawing buffer at the canvas's size in device pixels; draw again when it changes.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.devicePixelContentBoxSize[0];
      const width = Math.round(box?.inlineSize ?? element.clientWidth * window.devicePixelRatio);
      const height = Math.round(box?.blockSize ?? element.clientHeight * window.devicePixelRatio);
      if (width === element.width && height === element.height) return;
      element.width = width;
      element.height = height;
      const now = latest.current;
      renderPhoto(element, now.settings, now.grain, now.sample, now.view);
    });
    observer.observe(element, { box: 'device-pixel-content-box' });
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    latest.current = { settings, grain, sample, view };
    if (canvas.current && canvas.current.width > 0)
      renderPhoto(canvas.current, settings, grain, sample, view);
  }, [settings, grain, sample, view]);

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={title ?? t.recipe.previewLabel}
      className={`photo bg-raised ${className}`}
    />
  );
});
