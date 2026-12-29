import { AlphaType, ColorType, FilterMode, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';
import { useEffect, useState } from 'react';
import { Image, PixelRatio } from 'react-native';
import type { PhotoId } from '../core/stores';
import { ownPhoto, useApp } from '../state/library';
import { cover, type Focus } from './cover';
import { BRIGHTEST, brightnessOf, lightFor } from './legible';

interface Sample {
  asset: number;
  /** The middle of what is seen when the photo is cropped to an upright screen: people stand beside the names. */
  focus: Focus;
}

/** CC0, see assets/CREDITS.md. */
const SAMPLES: Readonly<Record<Exclude<PhotoId, 'own'>, Sample>> = {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  street: { asset: require('../../assets/samples/street.jpg') as number, focus: { x: 0.44, y: 0.5 } },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  portrait: { asset: require('../../assets/samples/portrait.jpg') as number, focus: { x: 0.44, y: 0.4 } },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  landscape: { asset: require('../../assets/samples/landscape.jpg') as number, focus: { x: 0.155, y: 0.5 } },
};
const CENTRE: Focus = { x: 0.5, y: 0.5 };

export interface Photo {
  key: string;
  image: SkImage;
  focus: Focus;
}

/** A size on the screen, in points. */
export interface Size {
  width: number;
  height: number;
}

/** A photo cut and scaled to the pixels it is shown on, so that drawing it is nothing but reading them. */
export interface Print {
  key: string;
  image: SkImage;
}

/** Decoded once and kept: the same few photos stand behind every page. */
const loaded = new Map<string, Photo>();
const prints = new Map<string, Print>();
const lights = new Map<string, number>();
/** The home page, the recipe page and one more, for each of the four photos at most. */
const MOST_PRINTS = 8;

async function load(key: string, uri: string, focus: Focus): Promise<Photo | undefined> {
  const encoded = Skia.Image.MakeImageFromEncoded(await Skia.Data.fromURI(uri));
  if (!encoded) return undefined;
  // Decoded here and now, and not in the first frame that shows it.
  const photo = { key, image: encoded.makeNonTextureImage() ?? encoded, focus };
  loaded.set(key, photo);
  return photo;
}

function drawn(photo: Photo, width: number, height: number): SkImage | undefined {
  const surface = Skia.Surface.Make(width, height);
  if (!surface) return undefined;
  const { image, focus } = photo;
  const place = cover({ width: image.width(), height: image.height() }, { width, height }, focus);
  surface
    .getCanvas()
    .drawImageRectOptions(
      image,
      Skia.XYWHRect(0, 0, image.width(), image.height()),
      Skia.XYWHRect(place.x, place.y, place.width, place.height),
      FilterMode.Linear,
      MipmapMode.Linear,
      null,
    );
  surface.flush();
  return surface.makeImageSnapshot();
}

export function printOf(photo: Photo, size: Size): Print | undefined {
  const width = PixelRatio.getPixelSizeForLayoutSize(size.width);
  const height = PixelRatio.getPixelSizeForLayoutSize(size.height);
  const key = `${photo.key} ${width}x${height}`;
  const known = prints.get(key);
  if (known) return known;
  const image = drawn(photo, width, height);
  if (!image) return undefined;
  const print = { key, image };
  prints.set(key, print);
  const [oldest] = prints.keys();
  if (prints.size > MOST_PRINTS && oldest !== undefined) prints.delete(oldest);
  return print;
}

const SMALL = { width: 24, height: 48 };
/** Where the names stand on an upright screen: left, around the middle. */
const NAMES = { x: 1, y: 16, width: 17, height: 22 };

/** How far a photo has to step back behind names on the whole screen. */
export function lightBehindNames(photo: Photo | undefined): number {
  if (!photo) return BRIGHTEST;
  const known = lights.get(photo.key);
  if (known !== undefined) return known;
  const pixels = drawn(photo, SMALL.width, SMALL.height)?.readPixels(NAMES.x, NAMES.y, {
    width: NAMES.width,
    height: NAMES.height,
    colorType: ColorType.RGBA_8888,
    alphaType: AlphaType.Unpremul,
  });
  const light = pixels instanceof Uint8Array ? lightFor(brightnessOf(pixels)) : BRIGHTEST;
  lights.set(photo.key, light);
  return light;
}

interface Wanted {
  key: string;
  uri: () => string;
  focus: Focus;
}

function wantedPhoto(id: PhotoId, own: string | null): Wanted {
  if (id === 'own' && own !== null) return { key: own, uri: () => ownPhoto.uri(own), focus: CENTRE };
  const name = id === 'own' ? 'landscape' : id;
  const { asset, focus } = SAMPLES[name];
  return { key: name, uri: () => Image.resolveAssetSource(asset)?.uri ?? '', focus };
}

/** Gets photos ready before anyone looks at them: the one in use first, at every size it will have. */
export async function getReady(ids: readonly PhotoId[], sizes: readonly Size[]): Promise<void> {
  const { ownPhoto: own } = useApp.getState().preferences;
  for (const id of ids) {
    const { key, uri, focus } = wantedPhoto(id, own);
    const photo = loaded.get(key) ?? (await load(key, uri(), focus));
    if (!photo) continue;
    lightBehindNames(photo);
    for (const size of sizes) printOf(photo, size);
  }
}

/** The photo the previews are shown on. Keeps the last one until the next is there. */
export function usePhoto(): Photo | undefined {
  const { photo: id, ownPhoto: own } = useApp((state) => state.preferences);
  const { key } = wantedPhoto(id, own);
  const [photo, setPhoto] = useState(() => loaded.get(key));

  useEffect(() => {
    let wanted = true;
    const known = loaded.get(key);
    if (known) setPhoto(known);
    else {
      const { uri, focus } = wantedPhoto(id, own);
      void load(key, uri(), focus).then((next) => {
        if (wanted && next) setPhoto(next);
      });
    }
    return () => {
      wanted = false;
    };
  }, [key, id, own]);

  return photo;
}
