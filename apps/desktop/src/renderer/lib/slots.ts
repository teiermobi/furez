import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { diffSettings, type Issue, type Recipe, type RecipeSettings, type SettingsPath } from '@frs/domain';
import type { CameraView, SlotTarget } from '../../shared/api';
import type { Strings } from '../../shared/i18n';
import { useCamera, useCustomSlots, useFsSlots, useRecipes } from './queries';

export const FS_SLOTS: readonly SlotTarget[] = ['FS1', 'FS2', 'FS3'];
export const CUSTOM_SLOTS: readonly SlotTarget[] = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'];

export interface SlotContent {
  /** The name stored in the camera (for FS slots the one this app left there). */
  name?: string;
  /** Never used so far: what lies there is not the owner's. Only known over Bluetooth. */
  empty?: boolean;
  settings: RecipeSettings;
  uncertain: SettingsPath[];
  issues: Issue[];
  /** The library recipe this slot holds, when every setting the slot is sure of agrees with it. */
  match?: { id: string; name: string };
}

/** What was read of one slot, over the cable or over Bluetooth. */
type SlotReading = Omit<SlotContent, 'match' | 'uncertain'> & { label: string; uncertain?: SettingsPath[] };

/** The readings by slot, each with the library recipe it holds. */
export function slotContents(
  readings: readonly SlotReading[],
  library: readonly Recipe[],
): Map<SlotTarget, SlotContent> {
  return new Map(
    readings.map(({ label, name, empty = false, settings, uncertain = [], issues }) => {
      const found = library.find(
        (recipe) =>
          !empty &&
          diffSettings(settings, recipe.settings).every((change) => uncertain.includes(change.path)),
      );
      return [
        label as SlotTarget,
        { name, empty, settings, uncertain, issues, match: found && { id: found.id, name: found.name } },
      ];
    }),
  );
}

/** What a slot is called in a list: its own name, else the recipe it matches, else its film. */
export function slotTitle(content: SlotContent, t: Strings): string {
  if (content.empty) return t.slots.empty;
  const own = content.name?.trim();
  if (own) return own;
  return content.match?.name ?? t.values.films[content.settings.filmSimulation];
}

/**
 * The last camera that was connected and readable. Unplugged, the camera view keeps showing what was read from it,
 * so it can be compared with the camera's own display (which only works while the cable is out).
 */
export const useLastCamera = create<{ last: CameraView | undefined; remember: (view: CameraView) => void }>(
  (set) => ({
    last: undefined,
    remember: (view) => {
      set({ last: view });
    },
  }),
);

/** Keeps `useLastCamera` current; called once, where the camera status is always on screen. */
export function useRememberCamera(): void {
  const camera = useCamera();
  const remember = useLastCamera((state) => state.remember);
  useEffect(() => {
    if (camera.data?.usbModeOk) remember(camera.data);
  }, [camera.data, remember]);
}

/**
 * Everything in the camera's slots, read once and shared by every view that shows them. With `live` false nothing
 * is read; what was read before stays available.
 */
export function useSlotContents(view: CameraView | undefined, live = true) {
  const ready = live && view?.usbModeOk === true;
  const custom = useCustomSlots(ready && view.customSlots.ok);
  const fs = useFsSlots(ready && view.fsSlots.ok);
  const recipes = useRecipes();

  const contents = useMemo(
    () =>
      slotContents(
        [...(fs.data ?? []).map((entry) => ({ ...entry, label: entry.slot })), ...(custom.data ?? [])],
        recipes.data ?? [],
      ),
    [fs.data, custom.data, recipes.data],
  );

  return { contents, fs, custom };
}
