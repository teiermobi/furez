import { openInterface } from '@frs/application';
import { File } from 'expo-file-system';
import { create } from 'zustand';
import { releaseProblemText, type Offer } from '../core/update';
import { inflateRaw } from '../core/zlib';
import { search, sendUpdate, useCamera } from './camera';
import { useApp } from './library';
import { useLink } from './link';
import { news, useNews } from './news';

interface UpdateState {
  /** A test version somebody chose. It goes before the public one. */
  chosen: (Offer & { bytes: Uint8Array }) | undefined;
  /** What the app asks the internet for. */
  busy: 'looking' | 'loading' | undefined;
  /** Somebody wants the newest version on the camera: it goes there as soon as the camera is found. */
  bringing: boolean;
  problem: string | undefined;
}

export const useUpdate = create<UpdateState>(() => ({
  chosen: undefined,
  busy: undefined,
  bringing: false,
  problem: undefined,
}));

const { getState: update, setState: set } = useUpdate;

/** The one that was fetched last, so that a second try needs no internet. */
let fetched: { version: string; bytes: Uint8Array } | undefined;

/** Far above the archive of a release. */
const LARGEST_FILE = 4 * 1024 * 1024;

async function online<T>(busy: 'looking' | 'loading', work: () => Promise<T>): Promise<T | undefined> {
  set({ busy, problem: undefined });
  try {
    return await work();
  } catch (error) {
    set({ problem: releaseProblemText(error, useApp.getState().t) });
    return undefined;
  } finally {
    set({ busy: undefined });
  }
}

/** Asks GitHub for the newest version, when somebody opens the page. */
export async function lookForRelease(): Promise<void> {
  if (!update().busy) await online('looking', () => news.look());
}

const connected = (): boolean => useCamera.getState().overview?.state.camera != null;
/** The camera is off and is being waited for: a search would only find that out again. */
const isAwaited = (): boolean => useLink.getState().phase === 'silent';

let isBringing = false;

/**
 * Brings the newest version to the camera in one go: finds the camera, fetches the version, sends it. A camera that has
 * it already gets nothing. Whatever is missing, the page says it, and goes on from there as soon as it is there.
 */
export async function bringNewest(): Promise<void> {
  const { newest } = useNews.getState();
  if (newest === null || update().busy || isBringing) return;
  isBringing = true;
  try {
    await bring(newest);
  } finally {
    isBringing = false;
  }
}

async function bring(newest: string): Promise<void> {
  set({ bringing: true, problem: undefined });
  if (!connected() && !isAwaited()) await search();
  if (!connected() || !update().bringing) return;
  try {
    if (fetched?.version !== newest) {
      const found = await online('loading', () => news.download());
      if (!found || !update().bringing) return;
      fetched = { version: found.version, bytes: found.files['FUREZ.BIN'] };
    }
    await sendUpdate(fetched.version, fetched.bytes, { onlyNewer: true });
  } finally {
    set({ bringing: false });
  }
}

/** Somebody has left the page, or wants something else. */
export function bringNothing(): void {
  set({ bringing: false });
}

export async function sendChosen(): Promise<void> {
  const { chosen } = update();
  if (chosen) await sendUpdate(chosen.version, chosen.bytes);
}

/** A test version from a file: FUREZ.BIN, or the package of a release. */
export async function chooseFile(uri: string): Promise<void> {
  set({ problem: undefined });
  try {
    const file = new File(uri);
    if (file.size > LARGEST_FILE) throw new Error('too large');
    const { version, bytes } = await openInterface(await file.bytes(), inflateRaw);
    set({ chosen: { version, bytes, file: true } });
  } catch {
    set({ problem: useApp.getState().t.update.noInterface });
  }
}

export function putFileAway(): void {
  set({ chosen: undefined, problem: undefined });
}
