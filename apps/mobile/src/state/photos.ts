import { groupShots, type CameraFile, type Shot, type ShotFile, type WirelessStage } from '@frs/application';
import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { cameraPhotos } from '../../modules/camera-link';
import type { PhotoSource } from '../camera/photo-source';
import { photoProblemText } from '../core/errors';
import { LatestFirst, partOf, sizeOf, type Part } from '../core/photos';
import { tell, useApp } from './library';

/** What is being fetched: which picture of how many, and how far it is (0 to 1). */
export interface Fetching {
  handle: number;
  at: number;
  count: number;
  part: number;
  /** Somebody has stopped it. The camera still hands out the file it has begun: nothing may come between its pieces. */
  ending: boolean;
}

interface PhotosState {
  available: boolean;
  stage: WirelessStage;
  shots: readonly Shot[];
  /** Files on the card, once the camera has counted them, and how many of them are read. */
  total: number | undefined;
  read: number;
  reading: boolean;
  /** The pictures somebody has picked, by their id. Undefined while nobody picks. */
  picked: ReadonlySet<string> | undefined;
  fetching: Fetching | undefined;
  /** The kind of the last failure. */
  problem: string | undefined;
}

const EMPTY = {
  stage: 'closed',
  shots: [],
  total: undefined,
  read: 0,
  reading: false,
  picked: undefined,
  fetching: undefined,
} as const;

export const usePhotos = create<PhotosState>(() => ({ available: false, ...EMPTY, problem: undefined }));

const { getState: photos, setState: set } = usePhotos;

/** So many files are read at a time: two or three screens. */
const PAGE = 48;
/** Room the phone keeps for itself. */
const RESERVE = 300_000_000;

let source: PhotoSource | undefined;
let stopListening: (() => void) | undefined;
let files: CameraFile[] = [];
/** The person asked for the end, or for one that just began. */
let closing = false;
let away = false;
let cancelled = false;
/** The grid has asked for more while files were fetched. */
let later = false;

AppState.addEventListener('change', (state) => {
  if (state === 'background') away = true;
  // What happened in the background is told right after the return.
  if (state === 'active') setTimeout(() => (away = false), 1500);
});

const small = new LatestFirst<string>(async (handle) => {
  const uri = await source?.thumbnail(handle);
  return uri?.ok ? uri.value : undefined;
});
const large = new LatestFirst<string>(async (handle) => {
  const file = photos()
    .shots.flatMap((shot) => shot.files)
    .find((one) => one.handle === handle);
  const uri = file && (await source?.preview(file));
  return uri?.ok ? uri.value : undefined;
}, 1);
/** Where the pictures of this connection lie on the phone. */
const seen = { small: new Map<number, string>(), large: new Map<number, string>() };

export function takePhotos(next: PhotoSource | undefined): void {
  stopListening?.();
  source = next;
  stopListening = next?.listen({ stage: enter, progress });
  forget();
  set({ available: next !== undefined, ...EMPTY, problem: undefined });
}

function enter(stage: WirelessStage): void {
  if (stage !== 'closed') {
    // What was on the way there comes too late once it is open.
    if (photos().stage !== 'open') set({ stage });
    return;
  }
  const lost = photos().stage === 'open' && !closing;
  forget();
  set({ ...EMPTY, ...(lost ? { problem: away ? 'RESTED' : 'DISCONNECTED' } : {}) });
}

function forget(): void {
  files = [];
  seen.small.clear();
  seen.large.clear();
}

export async function openPhotos(): Promise<void> {
  if (!source || photos().stage !== 'closed') return;
  closing = false;
  set({ ...EMPTY, stage: 'bluetooth', problem: undefined });
  const total = await source.open();
  if (!total.ok) {
    set({ ...EMPTY, ...(leaving() ? {} : { problem: total.error.kind }) });
    return;
  }
  // Not only through the news: they may still be on their way.
  set({ stage: 'open', total: total.value });
  await readMore();
}

export async function closePhotos(): Promise<void> {
  closing = true;
  cancelled = true;
  await source?.close();
  forget();
  set({ ...EMPTY });
}

/** The next files, older ones. The page asks for them before its end comes into sight. */
export async function readMore(): Promise<void> {
  const { stage, reading, read, total } = photos();
  if (!source || stage !== 'open' || reading || total === undefined || read >= total) return;
  // The camera does one thing at a time, and somebody waits for these files.
  if (photos().fetching) {
    later = true;
    return;
  }
  set({ reading: true });
  const page = await source.files(read, PAGE);
  if (photos().stage !== 'open') return;
  if (page.ok) {
    files = [...files, ...page.value.files];
    set({ shots: groupShots(files), total: page.value.total, read: read + PAGE, reading: false });
  } else if (photos().shots.length > 0) {
    // The end of the grid asks again.
    set({ reading: false });
  } else {
    await closePhotos();
    set({ problem: page.error.kind });
  }
}

export function pick(ids: readonly string[] | undefined): void {
  set({ picked: ids && new Set(ids) });
}

export function togglePicked(ids: readonly string[]): void {
  const picked = new Set(photos().picked);
  const all = ids.every((id) => picked.has(id));
  for (const id of ids) {
    if (all) picked.delete(id);
    else picked.add(id);
  }
  set({ picked });
}

/** A picture as soon as it is there. What is no longer on the screen is no longer asked for. */
function useFetched(
  kind: 'small' | 'large',
  handle: number | undefined,
  wanted: boolean,
): string | undefined {
  const [uri, setUri] = useState(() => (handle === undefined ? undefined : seen[kind].get(handle)));
  useEffect(() => {
    if (handle === undefined || !wanted) return;
    const known = seen[kind].get(handle);
    if (known !== undefined) {
      setUri(known);
      return;
    }
    return (kind === 'small' ? small : large).want(handle, (value) => {
      if (value === undefined) return;
      seen[kind].set(handle, value);
      setUri(value);
    });
  }, [kind, handle, wanted]);
  return uri;
}

export const useSmall = (handle: number | undefined): string | undefined => useFetched('small', handle, true);
export const useLarge = (handle: number | undefined, wanted: boolean): string | undefined =>
  useFetched('large', handle, wanted);

function progress(handle: number, received: number, size: number): void {
  const { fetching } = photos();
  if (fetching?.handle === handle && size > 0)
    set({ fetching: { ...fetching, part: Math.min(1, received / size) } });
}

export function stopFetching(): void {
  cancelled = true;
  const { fetching } = photos();
  if (fetching) set({ fetching: { ...fetching, ending: true } });
}

/** Fetches one picture after the other and hands each over as soon as it is whole. True if all of it was wanted to the end. */
async function fetchEach(
  shots: readonly Shot[],
  part: Part,
  take: (uris: string[]) => Promise<void> | void,
): Promise<boolean> {
  const { t } = useApp.getState();
  if (!source || photos().fetching) return false;
  if (sizeOf(shots.flatMap((shot) => partOf(shot, part))) > Paths.availableDiskSpace - RESERVE) {
    tell(t.photos.noRoom);
    return false;
  }
  cancelled = false;
  const wanted = shots.map((shot) => partOf(shot, part));
  const count = wanted.flat().length;
  let at = 0;
  small.hold();
  large.hold();
  try {
    for (const own of wanted) {
      const uris: string[] = [];
      for (const file of own) {
        if (stopped()) return false;
        at += 1;
        set({ fetching: { handle: file.handle, at, count, part: 0, ending: false } });
        const uri = await fetchOne(file);
        if (uri === undefined) return false;
        uris.push(uri);
      }
      await take(uris);
    }
    return !stopped();
  } finally {
    set({ fetching: undefined });
    small.release();
    large.release();
    if (later) void readMore();
    later = false;
  }
}

const stopped = (): boolean => cancelled;
const leaving = (): boolean => closing;

async function fetchOne(file: ShotFile): Promise<string | undefined> {
  const uri = await source?.original(file);
  if (uri?.ok) return uri.value;
  if (uri && !stopped() && photos().stage === 'open') {
    tell(photoProblemText(uri.error.kind, useApp.getState().t));
  }
  return undefined;
}

/** Puts pictures into the Photos app of the phone. */
export async function keepInPhotos(shots: readonly Shot[], part: Part): Promise<void> {
  const { t } = useApp.getState();
  const library = cameraPhotos;
  if (!library) return;
  // iOS asks before anything is fetched for nothing.
  const allowed = await library.keep([]);
  if (!allowed.ok) {
    tell(t.photos.denied);
    return;
  }
  let [kept, left] = [0, 0];
  const all = await fetchEach(shots, part, async (uris) => {
    const taken = await library.keep([uris]);
    const count = taken.ok ? taken.value : 0;
    kept += count;
    left += uris.length - count;
    for (const uri of uris) new File(uri).delete();
  });
  if (left > 0) tell(t.photos.notTaken(left));
  // What went wrong was said already.
  else if (kept > 0 && (all || stopped())) tell(t.photos.kept(kept));
  if (all) pick(undefined);
}

/** Hands pictures to another app, through the sheet of the system. */
export async function sharePhotos(shots: readonly Shot[], part: Part): Promise<void> {
  const uris: string[] = [];
  const all = await fetchEach(shots, part, (some) => {
    uris.push(...some);
  });
  if (!all || !cameraPhotos) return;
  if (await cameraPhotos.share(uris)) pick(undefined);
}
