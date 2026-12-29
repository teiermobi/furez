import type { RecipeSettings } from '@frs/domain';
import { create } from 'zustand';

/** What a scale points to while a finger is on it. Only the line that says the value listens, not the whole page. */
export const useLive = create<{ settings: RecipeSettings | undefined }>(() => ({ settings: undefined }));

export function showLive(settings: RecipeSettings | undefined): void {
  useLive.setState({ settings });
}
