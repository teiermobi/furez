import {
  FilterMode,
  ImageFormat,
  MipmapMode,
  Skia,
  TileMode,
  type SkImage,
} from '@shopify/react-native-skia';
import type { RecipeSettings } from '@frs/domain';
import { useEffect, useMemo, useState } from 'react';
import { PixelRatio } from 'react-native';
import type { PhotoId } from '../core/stores';
import { getReady, printOf, type Size } from './photos';
import { LOOK_SHADER } from './shader';
import { lookUniforms, STILL } from './uniforms';

/** A small photo in a list, in points. */
export const THUMB: Size = { width: 100, height: 76 };
const QUALITY = 88;
/** More than anyone has recipes, in two sizes. They are a few kilobytes each. */
const MOST = 600;

const EFFECT = Skia.RuntimeEffect.Make(LOOK_SHADER);
/** Developed once and kept: a list of pictures scrolls like any other, a list of canvases does not. */
const kept = new Map<string, string>();

function develop(photo: SkImage, look: number[], size: Size): string | undefined {
  const width = PixelRatio.getPixelSizeForLayoutSize(size.width);
  const height = PixelRatio.getPixelSizeForLayoutSize(size.height);
  const surface = Skia.Surface.Make(width, height);
  if (!surface || !EFFECT) return undefined;
  const scene = photo.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest, MipmapMode.None);
  const paint = Skia.Paint();
  paint.setShader(EFFECT.makeShaderWithChildren([...look, ...STILL], [scene, scene, scene]));
  surface.getCanvas().drawPaint(paint);
  surface.flush();
  const picture = surface.makeImageSnapshot();
  const uri = `data:image/jpeg;base64,${picture.encodeToBase64(ImageFormat.JPEG, QUALITY)}`;
  picture.dispose();
  surface.dispose();
  return uri;
}

/** One after the other, and whatever a finger wants goes first. The newest wish is on the screen now. */
const line: (() => void)[] = [];
let works = false;
function workOff(): void {
  const next = line.pop();
  works = next !== undefined;
  next?.();
  if (next) setTimeout(workOff, 0);
}

/** A scene as a recipe shows it, small. Nothing until it is there. */
export function useThumb(
  scene: PhotoId,
  settings: RecipeSettings,
  { width, height }: Size,
): string | undefined {
  const look = useMemo(() => lookUniforms(settings), [settings]);
  const key = `${scene} ${width}x${height} ${look.join(' ')}`;
  const [, come] = useState<string>();
  useEffect(() => {
    if (kept.has(key)) return;
    const row = { gone: false };
    const size = { width, height };
    void getReady([scene], [size]).then(() => {
      if (row.gone) return;
      line.push(() => {
        if (row.gone) return;
        const photo = printOf(scene, size);
        const uri = kept.get(key) ?? (photo && develop(photo, look, size));
        if (uri === undefined) return;
        kept.set(key, uri);
        const [oldest] = kept.keys();
        if (kept.size > MOST && oldest !== undefined) kept.delete(oldest);
        come(key);
      });
      if (!works) workOff();
    });
    return () => {
      row.gone = true;
    };
  }, [key, scene, look, width, height]);
  return kept.get(key);
}
