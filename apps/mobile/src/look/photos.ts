import { Skia, type SkImage } from '@shopify/react-native-skia';
import { useEffect, useState } from 'react';
import { Image } from 'react-native';
import type { PhotoId } from '../core/stores';
import { ownPhoto, useApp } from '../state/library';
import type { Focus } from './cover';

interface Sample {
  asset: number;
  /** What stays in view when the photo is cropped to an upright screen. */
  focus: Focus;
}

/** CC0, see assets/CREDITS.md. */
const SAMPLES: Readonly<Record<Exclude<PhotoId, 'own'>, Sample>> = {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  street: { asset: require('../../assets/samples/street.jpg') as number, focus: { x: 0.47, y: 0.5 } },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  portrait: { asset: require('../../assets/samples/portrait.jpg') as number, focus: { x: 0.51, y: 0.4 } },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  landscape: { asset: require('../../assets/samples/landscape.jpg') as number, focus: { x: 0.25, y: 0.5 } },
};
const CENTRE: Focus = { x: 0.5, y: 0.5 };

export interface Photo {
  key: string;
  image: SkImage;
  focus: Focus;
}

/** Decoded once and kept: the same few photos stand behind every page. */
const loaded = new Map<string, Photo>();

async function load(key: string, uri: string, focus: Focus): Promise<Photo | undefined> {
  const image = Skia.Image.MakeImageFromEncoded(await Skia.Data.fromURI(uri));
  if (!image) return undefined;
  const photo = { key, image, focus };
  loaded.set(key, photo);
  return photo;
}

/** The photo the previews are shown on. Keeps the last one until the next is there. */
export function usePhoto(): Photo | undefined {
  const { photo: id, ownPhoto: own } = useApp((state) => state.preferences);
  const sample = id === 'own' && own !== null ? undefined : SAMPLES[id === 'own' ? 'landscape' : id];
  const key = sample ? id : (own ?? '');
  const [photo, setPhoto] = useState(() => loaded.get(key));

  useEffect(() => {
    let wanted = true;
    const known = loaded.get(key);
    if (known) setPhoto(known);
    else {
      const uri = sample ? (Image.resolveAssetSource(sample.asset)?.uri ?? '') : ownPhoto.uri(key);
      void load(key, uri, sample?.focus ?? CENTRE).then((next) => {
        if (wanted && next) setPhoto(next);
      });
    }
    return () => {
      wanted = false;
    };
  }, [key, sample]);

  return photo;
}
