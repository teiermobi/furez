import { create } from 'zustand';
import type { SlotTarget } from '../../shared/api';
import { saveAccent, savedAccent, wearAccent, type AccentId } from './accent';
import type { SampleId } from './photo';

export type View =
  | 'library'
  | 'collection'
  | 'camera'
  | 'bluetooth'
  | 'shots'
  | 'studio'
  | 'backups'
  | 'interface'
  | 'settings';

/** How a recipe gets into the camera. */
export type WriteWay = 'usb' | 'bluetooth';

interface Toast {
  id: number;
  text: string;
  tone: 'plain' | 'good' | 'bad';
}

interface UiState {
  view: View;
  selectedRecipeId: string | undefined;
  /** The slot the camera dial points at. */
  slot: SlotTarget;
  /** Recipe and slot of an open write flow. */
  writing: { target: SlotTarget; recipeId: string; way: WriteWay } | undefined;
  toasts: Toast[];
  /** The photo every preview shows the recipes on. */
  sample: SampleId;
  /** The one colour of the app. */
  accent: AccentId;
  /** Where the photo view reads from; undefined: a card when there is one, else the camera. */
  shotSource: string | undefined;
  /** The page for an update without a card: open, or on the way to bring the newest version as soon as it can. */
  update: 'open' | 'bringing' | undefined;
  setUpdate: (update: UiState['update']) => void;
  go: (view: View) => void;
  chooseShotSource: (id: string | undefined) => void;
  setSample: (sample: SampleId) => void;
  setAccent: (accent: AccentId) => void;
  select: (id: string | undefined) => void;
  pointAt: (slot: SlotTarget) => void;
  startWrite: (target: SlotTarget, recipeId: string, way?: WriteWay) => void;
  endWrite: () => void;
  toast: (text: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
}

let toastId = 0;
const TOAST_MS = 3600;
const SAMPLE_KEY = 'frs.sample';
const SAMPLE_IDS: readonly SampleId[] = ['street', 'portrait', 'landscape'];

function savedSample(): SampleId {
  const stored = localStorage.getItem(SAMPLE_KEY);
  return SAMPLE_IDS.find((id) => id === stored) ?? 'street';
}

export const useUi = create<UiState>((set, get) => ({
  view: 'library',
  selectedRecipeId: undefined,
  slot: 'C1',
  writing: undefined,
  toasts: [],
  sample: savedSample(),
  accent: savedAccent(),
  shotSource: undefined,
  update: undefined,
  setUpdate: (update) => {
    set({ update });
  },
  go: (view) => {
    // Connecting over Bluetooth belongs to it. Whoever goes anywhere else has something different in mind.
    set(view === 'bluetooth' || view === 'interface' ? { view } : { view, update: undefined });
  },
  chooseShotSource: (id) => {
    set({ shotSource: id });
  },
  setSample: (sample) => {
    localStorage.setItem(SAMPLE_KEY, sample);
    set({ sample });
  },
  setAccent: (accent) => {
    saveAccent(accent);
    wearAccent(accent);
    set({ accent });
  },
  select: (id) => {
    set({ selectedRecipeId: id });
  },
  pointAt: (slot) => {
    set({ slot });
  },
  startWrite: (target, recipeId, way = 'usb') => {
    set({ writing: { target, recipeId, way }, slot: target });
  },
  endWrite: () => {
    set({ writing: undefined });
  },
  toast: (text, tone = 'plain') => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, text, tone }] });
    setTimeout(() => {
      get().dismissToast(id);
    }, TOAST_MS);
  },
  dismissToast: (id) => {
    set({ toasts: get().toasts.filter((toast) => toast.id !== id) });
  },
}));
