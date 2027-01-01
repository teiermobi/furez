import type { CameraFile, Shot, ShotFile } from '@frs/application';
import { err, type Result } from '@frs/domain';
import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { cameraPhotos } from '../../modules/camera-link';
import type { PhotoProblem, PhotoResult, PhotoSource, PhotoStage } from '../camera/photo-source';
import { photoProblemText } from '../core/errors';
import { endsTheWay, LatestFirst, partOf, sizeOf, wholeShots, type Part } from '../core/photos';
import { tell, useApp } from './library';
import { makeRoom, wantBack } from './link';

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
  stage: PhotoStage;
  shots: readonly Shot[];
  /** Files on the card, once the camera has counted them, and how many of them are read. */
  total: number | undefined;
  read: number;
  reading: boolean;
  /** The pictures somebody has picked, by their id. Undefined while nobody picks. */
  picked: ReadonlySet<string> | undefined;
  fetching: Fetching | undefined;
  /** So many pictures somebody waits for right now. As long as it is none, nothing is said about the connection. */
  awaited: number;
  /** The kind of the last failure. While there are pictures, the way back is closed until somebody asks for it. */
  problem: string | undefined;
  /** How often the way was opened. What did not come before is asked for again. */
  openings: number;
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

export const usePhotos = create<PhotosState>(() => ({
  available: false,
  ...EMPTY,
  awaited: 0,
  problem: undefined,
  openings: 0,
}));

const { getState: photos, setState: set } = usePhotos;

/** So many files are read at a time: an X-E5 needs up to half a second for each, and somebody waits for the first ones. */
const PAGE = 6;
/** So many more are read when the end of the grid comes near: two or three screens. */
const AHEAD = 48;
/** Room the phone keeps for itself. */
const RESERVE = 300_000_000;

let source: PhotoSource | undefined;
let stopListening: (() => void) | undefined;
let files: CameraFile[] = [];
/** The person asked for the end, or for one that just began. */
let closing = false;
let cancelled = false;
/** The end that is under way. */
let ending: Promise<void> | undefined;
/** The way that was begun last has reported its first step. Whatever comes before that is about an earlier one. */
let begun = false;
/** The camera was silent before it was asked for the photos: there is no need to find that out again. */
let wasSilent = false;
/** The list is wanted up to this file. */
let wanted = 0;
/** So many files at the front of the list have come since and are not read yet. */
let newer = 0;
/** How often the camera was given away. What was asked before that is no failure. */
let givenAway = 0;
/** The way back that is under way. */
let waking: PhotoResult<number> | undefined;
/** Counts sessions: what an earlier one still answers no longer counts. */
let session = 0;

/** The connection may end at any time, and comes back with the next question. When it does not, that is said once. */
async function ask<T>(question: (source: PhotoSource) => PhotoResult<T>): Promise<Result<T, PhotoProblem>> {
  if (!source || photos().problem !== undefined) return err({ kind: 'DISCONNECTED' });
  const [own, given] = [session, givenAway];
  const back = waking !== undefined || photos().stage === 'resting' ? await wakePhotos() : undefined;
  if (own !== session || given !== givenAway) return err({ kind: 'DISCONNECTED' });
  const answer = back?.ok === false ? back : await question(source);
  const isOver = own !== session || given !== givenAway;
  if (!answer.ok && !isOver && endsTheWay(answer.error.kind, photos().stage)) {
    set({ problem: answer.error.kind });
  }
  return answer;
}

/** A question for a picture somebody has before them. */
async function askNow<T>(
  question: (source: PhotoSource) => PhotoResult<T>,
): Promise<Result<T, PhotoProblem>> {
  set({ awaited: photos().awaited + 1 });
  try {
    return await ask(question);
  } finally {
    set({ awaited: photos().awaited - 1 });
  }
}

const small = new LatestFirst<string>(async (handle) => {
  const uri = await askNow((from) => from.thumbnail(handle));
  return uri.ok ? uri.value : undefined;
});
const large = new LatestFirst<string>(async (handle) => {
  const file = photos()
    .shots.flatMap((shot) => shot.files)
    .find((one) => one.handle === handle);
  const uri = file && (await askNow((from) => from.preview(file)));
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

function enter(stage: PhotoStage): void {
  const { stage: before, total, openings } = photos();
  const first = !begun && stage === 'bluetooth';
  if (stage === 'closed') {
    // Whoever closes it, or opens it, says what comes of that.
    if (closing || !begun || total === undefined) return;
    forget();
    set({ ...EMPTY, problem: 'DISCONNECTED' });
  } else if (first) {
    begun = true;
    if (!wasSilent) set({ stage });
  } else if (stage === 'open') {
    if (before === 'open') return;
    set({ stage, problem: undefined, openings: openings + 1 });
    if (total !== undefined) void lookForNew();
  } else if (before !== 'open' || stage === 'again' || stage === 'resting') {
    // Once it is open, what was on the way there comes too late.
    set({ stage });
  }
}

function forget(): void {
  session += 1;
  wanted = 0;
  newer = 0;
  waking = undefined;
  files = [];
  seen.small.clear();
  seen.large.clear();
}

/** All the way to the photos. For a camera that is off it waits: switched on, it is found without another tap. */
export async function openPhotos(): Promise<void> {
  if (!source || photos().stage !== 'closed') return;
  const from = source;
  closing = false;
  begun = false;
  wasSilent = false;
  forget();
  const own = session;
  set({ ...EMPTY, stage: 'bluetooth', problem: undefined });
  await ending;
  const silent = await makeRoom();
  wantBack();
  if (own !== session) return;
  wasSilent = silent;
  if (silent) set({ stage: 'away' });
  const total = await from.open();
  if (own !== session) return;
  if (!total.ok) {
    set({ ...EMPTY, problem: total.error.kind });
    return;
  }
  // Not only through the news: they may still be on their way.
  set({ stage: 'open', total: total.value });
  await readMore();
}

/** Back to a camera at rest, with everything that was read from it. */
export function wakePhotos(): PhotoResult<number> {
  if (waking) return waking;
  const way = comeBack().finally(() => {
    if (waking === way) waking = undefined;
  });
  waking = way;
  return way;
}

async function comeBack(): PhotoResult<number> {
  const from = source;
  const [own, given] = [session, givenAway];
  const isOver = (): boolean => own !== session || given !== givenAway;
  if (!from) return err({ kind: 'DISCONNECTED' });
  // From here on nobody else calls the camera.
  set({ stage: 'again', problem: undefined });
  await resting;
  await makeRoom();
  if (isOver()) return err({ kind: 'DISCONNECTED' });
  wantBack();
  const total = await from.open();
  if (isOver()) return err({ kind: 'DISCONNECTED' });
  if (total.ok) {
    enter('open');
    learn(total.value);
    void read();
  } else set({ stage: 'resting' });
  return total;
}

/** After the way back has failed once: somebody has switched the camera on again. */
export async function reopenPhotos(): Promise<void> {
  if (!source || photos().problem === undefined) return;
  const [own, given] = [session, givenAway];
  const total = await wakePhotos();
  if (own === session && given === givenAway && !total.ok) set({ problem: total.error.kind });
}

let resting: Promise<void> | undefined;

/** The camera is wanted for something else, or nobody looks. Everything that was read stays. */
export function restPhotos(): Promise<void> {
  const { stage, total } = photos();
  if (!source || stage === 'closed') return ending ?? Promise.resolve();
  if (total === undefined) return closePhotos();
  givenAway += 1;
  cancelled = true;
  waking = undefined;
  set({ stage: 'resting' });
  resting = source.rest().finally(() => (resting = undefined));
  return resting;
}

/** Pictures may have been taken while the connection was away. */
async function lookForNew(): Promise<void> {
  const own = session;
  const total = await source?.open();
  if (own === session && total?.ok && learn(total.value)) await read();
}

/** True if there are more files than before. They are the newest ones, and everything else has moved back. */
function learn(total: number): boolean {
  const { total: before, read: upTo } = photos();
  const more = before === undefined ? 0 : total - before;
  if (more <= 0) return false;
  newer += more;
  wanted += more;
  set({ total, read: upTo + more });
  return true;
}

export function closePhotos(): Promise<void> {
  ending ??= close().finally(() => (ending = undefined));
  return ending;
}

async function close(): Promise<void> {
  closing = true;
  cancelled = true;
  forget();
  await source?.close();
  set({ ...EMPTY, problem: undefined });
}

/** The next files, older ones. The page asks for them before its end comes into sight. */
export async function readMore(): Promise<void> {
  wanted = Math.max(wanted, photos().read + AHEAD);
  await read();
}

async function read(): Promise<void> {
  if (photos().reading) return;
  const [own, given] = [session, givenAway];
  set({ reading: true });
  while (own === session) {
    const { read: from, total = 0, fetching } = photos();
    // The camera does one thing at a time, and somebody waits for the files that are being fetched.
    if (fetching || (newer === 0 && from >= Math.min(total, wanted))) break;
    // The new ones first, and of them the oldest: so the list never has a gap.
    const fresh = Math.min(newer, PAGE);
    const start = fresh > 0 ? newer - fresh : from;
    const page = await ask((camera) => camera.files(start, fresh || PAGE));
    if (own !== session) return;
    // Asked before the list grew: these are other files than those that were meant.
    if (page.ok && learn(page.value.total)) continue;
    if (!page.ok) {
      // The end of the grid asks again, or whoever opens the way anew.
      if (photos().shots.length > 0 || given !== givenAway) break;
      await closePhotos();
      set({ problem: page.error.kind });
      return;
    }
    if (fresh > 0) {
      newer -= fresh;
      files = [...page.value.files, ...files];
      set({ shots: wholeShots(files, photos().read < page.value.total) });
      continue;
    }
    files = [...files, ...page.value.files];
    const next = from + PAGE;
    set({ shots: wholeShots(files, next < page.value.total), total: page.value.total, read: next });
  }
  if (own === session) set({ reading: false });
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
  const openings = usePhotos((state) => state.openings);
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
  }, [kind, handle, wanted, openings]);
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
    void read();
  }
}

const stopped = (): boolean => cancelled;

async function fetchOne(file: ShotFile): Promise<string | undefined> {
  const uri = await askNow((from) => from.original(file));
  if (uri.ok) return uri.value;
  // That the camera is gone stands on the page already.
  if (!stopped() && photos().stage !== 'closed' && photos().problem === undefined) {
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
