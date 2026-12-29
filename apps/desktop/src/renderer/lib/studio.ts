import { create } from 'zustand';
import type { ClaudeLook, LookResult } from '../../shared/api';

/**
 * What "Rezept aus Fotos" is working on. It lives outside the view, so the photos, the measurement and Claude's answer
 * are still there after a look at the library or the camera, and an analysis that finishes meanwhile is not lost.
 */
export interface StudioState {
  paths: string[];
  result: LookResult | undefined;
  analyzing: boolean;
  claude: ClaudeLook | undefined;
  asking: boolean;
  claudeError: string | undefined;
  wish: string;
  showing: 'local' | 'claude';
  name: string;
  /** Counts analyses, so that only the answer to the latest one is kept. */
  ticket: number;
  patch: (patch: Partial<Omit<StudioState, 'patch'>>) => void;
}

export const useStudio = create<StudioState>((set) => ({
  paths: [],
  result: undefined,
  analyzing: false,
  claude: undefined,
  asking: false,
  claudeError: undefined,
  wish: '',
  showing: 'local',
  name: '',
  ticket: 0,
  patch: (patch) => {
    set(patch);
  },
}));
