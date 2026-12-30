import { AlphaType, ColorType, FilterMode, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';
import { useEffect, useMemo, useReducer } from 'react';
import { Image, PixelRatio } from 'react-native';
import { nearestFirst } from '../core/scenes';
import type { PhotoId } from '../core/stores';
import { ownPhoto, useApp } from '../state/library';
import { cover, type Focus } from './cover';
import { BRIGHTEST, brightnessOf, lightFor } from './legible';

interface Sample {
  asset: number;
  /** The middle of what is seen when the photo is cropped to an upright screen: people stand beside the names. */
  focus: Focus;
}

/* eslint-disable @typescript-eslint/no-require-imports -- pictures come into the bundle this way */
/** CC0, see assets/CREDITS.md. */
const SAMPLES: Readonly<Record<Exclude<PhotoId, 'own'>, Sample>> = {
  street: { asset: require('../../assets/samples/street.jpg') as number, focus: { x: 0.44, y: 0.5 } },
  portrait: { asset: require('../../assets/samples/portrait.jpg') as number, focus: { x: 0.44, y: 0.4 } },
  landscape: { asset: require('../../assets/samples/landscape.jpg') as number, focus: { x: 0.155, y: 0.5 } },
  evening: { asset: require('../../assets/samples/evening.jpg') as number, focus: { x: 0.45, y: 0.5 } },
  night: { asset: require('../../assets/samples/night.jpg') as number, focus: { x: 0.5, y: 0.5 } },
  interior: { asset: require('../../assets/samples/interior.jpg') as number, focus: { x: 0.52, y: 0.5 } },
};
/* eslint-enable @typescript-eslint/no-require-imports */
const CENTRE: Focus = { x: 0.5, y: 0.5 };

/** A size on the screen, in points. */
export interface Size {
  width: number;
  height: number;
}

/** How much light a photo keeps behind all of the names, and behind the one at the mark. */
interface Light {
  names: number;
  mark: number;
}

/**
 * A photo cut and scaled to the pixels it is shown on, so that drawing it is nothing but reading them. The photo itself
 * is let go: all of them decoded would be a hundred megabytes that nobody looks at.
 */
const prints = new Map<string, SkImage>();
const lights = new Map<string, Light>();
/** Three sizes of every scene, one of them tiny, and a few for the pages that show one of their own. */
const MOST_PRINTS = 27;

/** Every pixel is the middle of four: this way nothing gets lost and no single bright dot is left over. */
function halved(image: SkImage): SkImage | undefined {
  const [width, height] = [Math.ceil(image.width() / 2), Math.ceil(image.height() / 2)];
  const surface = Skia.Surface.Make(width, height);
  surface
    ?.getCanvas()
    .drawImageRectOptions(
      image,
      Skia.XYWHRect(0, 0, 2 * width, 2 * height),
      Skia.XYWHRect(0, 0, width, height),
      FilterMode.Linear,
      MipmapMode.None,
      null,
    );
  surface?.flush();
  return surface?.makeImageSnapshot();
}

function drawn(image: SkImage, focus: Focus, width: number, height: number): SkImage | undefined {
  const place = cover({ width: image.width(), height: image.height() }, { width, height }, focus);
  if (place.width < image.width() / 2) {
    const half = halved(image);
    const small = half && drawn(half, focus, width, height);
    half?.dispose();
    if (small) return small;
  }
  const surface = Skia.Surface.Make(width, height);
  if (!surface) return undefined;
  surface
    .getCanvas()
    .drawImageRectOptions(
      image,
      Skia.XYWHRect(0, 0, image.width(), image.height()),
      Skia.XYWHRect(place.x, place.y, place.width, place.height),
      FilterMode.Linear,
      MipmapMode.None,
      null,
    );
  surface.flush();
  return surface.makeImageSnapshot();
}

const SMALL = { width: 24, height: 48 };
/** Where the names stand on an upright screen: left, around the middle. */
const NAMES = { x: 1, y: 16, width: 17, height: 22 };
/** The one at the mark, with the small line under it. */
const AT_MARK = { ...NAMES, y: 22, height: 6 };

/** How far a photo has to step back behind names on the whole screen. */
function lightOf(image: SkImage, focus: Focus): Light {
  const small = drawn(image, focus, SMALL.width, SMALL.height);
  const behind = ({ x, y, width, height }: typeof NAMES): number => {
    const pixels = small?.readPixels(x, y, {
      width,
      height,
      colorType: ColorType.RGBA_8888,
      alphaType: AlphaType.Unpremul,
    });
    return pixels instanceof Uint8Array ? lightFor(brightnessOf(pixels)) : BRIGHTEST;
  };
  return { names: behind(NAMES), mark: behind(AT_MARK) };
}

interface Wanted {
  key: string;
  uri: () => string;
  focus: Focus;
}

/** Nothing where the own photo would stand. */
function wantedPhoto(id: PhotoId, own: string | null): Wanted | undefined {
  if (id === 'own')
    return own === null ? undefined : { key: own, uri: () => ownPhoto.uri(own), focus: CENTRE };
  const { asset, focus } = SAMPLES[id];
  return { key: id, uri: () => Image.resolveAssetSource(asset)?.uri ?? '', focus };
}

const keyOf = (photo: string, { width, height }: Size): string =>
  `${photo} ${PixelRatio.getPixelSizeForLayoutSize(width)}x${PixelRatio.getPixelSizeForLayoutSize(height)}`;

async function draw(id: PhotoId, own: string | null, sizes: readonly Size[]): Promise<void> {
  const wanted = wantedPhoto(id, own);
  if (!wanted) return;
  const { key, uri, focus } = wanted;
  const missing = sizes.filter((size) => !prints.has(keyOf(key, size)));
  if (missing.length === 0) return;
  const encoded = Skia.Image.MakeImageFromEncoded(await Skia.Data.fromURI(uri()));
  if (!encoded) return;
  // Decoded once for all the sizes.
  const photo = encoded.makeNonTextureImage() ?? encoded;
  if (!lights.has(key)) lights.set(key, lightOf(photo, focus));
  for (const size of missing) {
    const print = drawn(
      photo,
      focus,
      PixelRatio.getPixelSizeForLayoutSize(size.width),
      PixelRatio.getPixelSizeForLayoutSize(size.height),
    );
    if (print) prints.set(keyOf(key, size), print);
    const [oldest] = prints.keys();
    if (prints.size > MOST_PRINTS && oldest !== undefined) prints.delete(oldest);
  }
  photo.dispose();
}

/** One after the other, so that nothing is drawn twice when two pages want it. */
let line = Promise.resolve();

/** Gets photos ready before anyone looks at them, at every size they will have. */
export function getReady(ids: readonly PhotoId[], sizes: readonly Size[]): Promise<void> {
  for (const id of ids)
    line = line
      .then(() => draw(id, useApp.getState().preferences.ownPhoto, sizes))
      .catch(() => undefined)
      // Whatever a finger has begun meanwhile goes first.
      .then(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return line;
}

/** What is black keeps its light. */
const DARK: Light = { names: BRIGHTEST, mark: BRIGHTEST };
/** Stands in for a photo that is not there: the page behind it. */
const nothing = ((): SkImage | undefined => {
  const surface = Skia.Surface.Make(1, 1);
  surface?.getCanvas().clear(Skia.Color('black'));
  return surface?.makeImageSnapshot();
})();

/** A scene at one size, once it is ready. */
export function printOf(id: PhotoId, size: Size): SkImage | undefined {
  const wanted = wantedPhoto(id, useApp.getState().preferences.ownPhoto);
  return wanted && prints.get(keyOf(wanted.key, size));
}

/** The empty place for the own photo needs nothing drawn. */
function isReady(id: PhotoId, own: string | null, size: Size): boolean {
  const wanted = wantedPhoto(id, own);
  return !wanted || prints.has(keyOf(wanted.key, size));
}

/** One for every scene. */
export interface Pictures {
  images: readonly (SkImage | undefined)[];
  lights: readonly Light[];
  ready: readonly boolean[];
}

/** The scenes at one size: the one in the middle first, then its neighbours, then the others. */
export function usePictures(ids: readonly PhotoId[], size: Size, centre: number): Pictures {
  const own = useApp((state) => state.preferences.ownPhoto);
  const [drawnSoFar, more] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const page = { gone: false };
    const order = nearestFirst(ids, centre);
    void (async () => {
      for (const part of [order.slice(0, 1), order.slice(1, 3), order.slice(3)]) {
        if (part.every((id) => isReady(id, own, size))) continue;
        await getReady(part, [size]);
        if (page.gone) return;
        more();
      }
    })();
    return () => {
      page.gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the middle only says what comes first
  }, [ids, size, own]);
  return useMemo(() => {
    const photos = ids.map((id) => wantedPhoto(id, own)?.key);
    return {
      images: photos.map(
        (photo) => (photo === undefined ? undefined : prints.get(keyOf(photo, size))) ?? nothing,
      ),
      lights: photos.map((photo) => (photo === undefined ? undefined : lights.get(photo)) ?? DARK),
      ready: ids.map((id) => isReady(id, own, size)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- counts what has been drawn since
  }, [ids, size, own, drawnSoFar]);
}
