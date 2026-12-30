import { openInterface } from '@frs/application';
import { File } from 'expo-file-system';
import { create } from 'zustand';
import { releases } from '../camera/releases';
import { releaseProblemText, type Offer } from '../core/update';
import { inflateRaw } from '../core/zlib';
import { sendUpdate } from './camera';
import { useApp } from './library';

interface UpdateState {
  /** The newest public version. */
  newest: Offer | undefined;
  /** A test version somebody chose. It goes before the public one. */
  chosen: (Offer & { bytes: Uint8Array }) | undefined;
  /** What the app asks the internet for. */
  busy: 'looking' | 'loading' | undefined;
  problem: string | undefined;
}

export const useUpdate = create<UpdateState>(() => ({
  newest: undefined,
  chosen: undefined,
  busy: undefined,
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
  if (update().busy) return;
  const newest = await online('looking', () => releases.newest());
  if (newest) set({ newest: { version: newest.version, file: false } });
}

export async function sendOffer(): Promise<void> {
  const { chosen, newest, busy } = update();
  if (busy) return;
  if (chosen) return sendUpdate(chosen.version, chosen.bytes);
  if (!newest) return;
  if (fetched?.version !== newest.version) {
    const bytes = await online('loading', () => releases.fetch());
    if (!bytes) return;
    fetched = { version: newest.version, bytes };
  }
  await sendUpdate(fetched.version, fetched.bytes);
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
