import { useCallback, useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Recipe } from '@frs/domain';
import type { CollectionState } from '@frs/application';
import type {
  AppInfo,
  Events,
  ShotMetaView,
  ShotSourceView,
  ShotsView,
  WirelessView,
} from '../../shared/api';
import { call, errorText, useEvent } from './api';
import { speak, strings } from './language';
import { useUi } from './store';

export const KEYS = {
  recipes: ['recipes'],
  collection: ['collection'],
  info: ['info'],
  settings: ['settings'],
  camera: ['camera'],
  customSlots: ['camera', 'custom'],
  fsSlots: ['camera', 'fs'],
  pending: ['camera', 'pending'],
  backups: ['backups'],
  shots: ['shots'],
  shotSources: ['shots', 'sources'],
  wireless: ['wireless'],
  interface: ['interface'],
  news: ['news'],
  update: ['update'],
  bluetooth: ['bluetooth'],
  bluetoothSlots: ['bluetooth', 'slots'],
} as const;

/** The listing of one source; `shotDetails` likewise. */
export const shotList = (source: string) => [...KEYS.shots, 'list', source] as const;
export const shotDetails = (source: string, id: string | undefined) =>
  [...KEYS.shots, 'details', source, id] as const;
const CAMERA_SOURCE: ShotSourceView = { id: 'camera', kind: 'camera', name: null };

const CAMERA_POLL_MS = 5000;
const NEWS_POLL_MS = 60 * 60 * 1000;

export function useRecipes() {
  return useQuery({ queryKey: KEYS.recipes, queryFn: () => call('library.list') });
}

/** The recipes of FUREZ to take from. A newer state shows up as soon as main has it. */
export function useCollection() {
  const client = useQueryClient();
  const onChange = useCallback(
    (state: Events['collection.changed']) => {
      client.setQueryData<CollectionState>(KEYS.collection, state);
    },
    [client],
  );
  useEvent('collection.changed', onChange);
  return useQuery({
    queryKey: KEYS.collection,
    queryFn: () => call('collection.list'),
    // Main looks for a newer one once a day; whoever leaves the app open for days gets it as well.
    refetchInterval: NEWS_POLL_MS,
  });
}

/** Whether there is a new version for the camera. Main looks for one once an hour, and says so when it finds one. */
export function useInterfaceNews() {
  const client = useQueryClient();
  const onChange = useCallback(() => {
    for (const queryKey of [KEYS.news, KEYS.interface, KEYS.update])
      void client.invalidateQueries({ queryKey });
  }, [client]);
  useEvent('interface.changed', onChange);
  return useQuery({
    queryKey: KEYS.news,
    queryFn: () => call('interface.news'),
    refetchInterval: NEWS_POLL_MS,
  });
}

export function useInfo() {
  return useQuery({ queryKey: KEYS.info, queryFn: () => call('app.info') });
}

export function useSettings() {
  return useQuery({ queryKey: KEYS.settings, queryFn: () => call('settings.get') });
}

export function useCamera() {
  return useQuery({
    queryKey: KEYS.camera,
    queryFn: () => call('camera.overview'),
    refetchInterval: CAMERA_POLL_MS,
  });
}

export function useCustomSlots(enabled: boolean) {
  return useQuery({
    queryKey: KEYS.customSlots,
    queryFn: () => call('camera.customSlots'),
    enabled,
    staleTime: 15_000,
    // Kept after unplugging, so the last reading can be held against the camera's own display.
    gcTime: Infinity,
  });
}

export function useFsSlots(enabled: boolean) {
  return useQuery({
    queryKey: KEYS.fsSlots,
    queryFn: () => call('camera.fsSlots'),
    enabled,
    staleTime: 15_000,
    gcTime: Infinity,
  });
}

export function usePending(enabled: boolean) {
  return useQuery({ queryKey: KEYS.pending, queryFn: () => call('camera.pending'), enabled });
}

/** Plugging and unplugging refresh everything that comes from the camera. */
export function useCameraEvents(): void {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const onChange = useCallback(
    (event: { attached: boolean; name?: string }) => {
      void client.invalidateQueries({ queryKey: KEYS.camera });
      void client.invalidateQueries({ queryKey: shotList('camera') });
      void client.invalidateQueries({ queryKey: [...KEYS.shots, 'details', 'camera'] });
      const { status } = strings();
      const name = event.name ?? status.camera;
      toast(
        event.attached ? status.plugged(name) : status.unplugged(name),
        event.attached ? 'good' : 'plain',
      );
    },
    [client, toast],
  );
  useEvent('camera.changed', onChange);
  const onBridge = useCallback(() => {
    void client.invalidateQueries({ queryKey: KEYS.info });
    void client.invalidateQueries({ queryKey: KEYS.camera });
  }, [client]);
  useEvent('bridge.state', onBridge);
}

/** Follows the language main speaks: after a change in the settings at once, and after a reload of the page. */
export function useSpokenLanguage(): void {
  const client = useQueryClient();
  const language = useInfo().data?.language;
  useEffect(() => {
    if (language) speak(language);
  }, [language]);
  const onLanguage = useCallback(
    (event: Events['language.changed']) => {
      client.setQueryData<AppInfo>(KEYS.info, (info) => info && { ...info, language: event.language });
      speak(event.language);
    },
    [client],
  );
  useEvent('language.changed', onLanguage);
}

/** Where shots can be read from: the camera, and the memory cards the Mac has mounted. */
export function useShotSources() {
  return useQuery({
    queryKey: KEYS.shotSources,
    queryFn: () => call('shots.sources'),
    staleTime: Infinity,
    placeholderData: [CAMERA_SOURCE],
  });
}

/**
 * The source the photo view shows: the one chosen while it is there, else a card, else the camera. Not ready
 * until main has said which cards there are, so a card put in before the start is read first, not the camera.
 */
export function useShotSource(): { source: ShotSourceView; sources: ShotSourceView[]; ready: boolean } {
  const query = useShotSources();
  const sources = query.data ?? [CAMERA_SOURCE];
  const chosen = useUi((state) => state.shotSource);
  const source =
    sources.find((entry) => entry.id === chosen) ??
    sources.find((entry) => entry.kind === 'card') ??
    CAMERA_SOURCE;
  return { source, sources, ready: query.isSuccess && !query.isPlaceholderData };
}

/** The photos of one source, newest first. The camera's are read again on plugging and unplugging. */
export function useShots(source: string, enabled = true) {
  return useQuery({
    queryKey: shotList(source),
    queryFn: () => call('shots.list', { source }),
    staleTime: 30_000,
    enabled,
  });
}

/** The way to the camera's photos without a cable; main reports every change. */
export function useWireless(): WirelessView {
  const wireless = useQuery({
    queryKey: KEYS.wireless,
    queryFn: () => call('wireless.status'),
    staleTime: Infinity,
  });
  return wireless.data ?? { stage: 'closed' };
}

/** How long shots read in a row are collected before the list is redrawn once for all of them. */
const META_BATCH_MS = 80;

/**
 * Shots read in the background land in their listing as they come, a few at a time. A card put in is shown at
 * once; one taken out drops out of the window.
 */
export function useShotEvents(): void {
  const client = useQueryClient();
  const choose = useUi((state) => state.chooseShotSource);
  const waiting = useRef(new Map<string, Map<string, ShotMetaView>>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onMeta = useCallback(
    (meta: Events['shots.meta']) => {
      const { source, ...view } = meta;
      const batch = waiting.current.get(source) ?? new Map<string, ShotMetaView>();
      batch.set(view.id, view);
      waiting.current.set(source, batch);
      if (timer.current !== undefined) return;
      timer.current = setTimeout(() => {
        timer.current = undefined;
        const batches = waiting.current;
        waiting.current = new Map();
        for (const [from, metas] of batches)
          client.setQueryData<ShotsView>(shotList(from), (old) =>
            old
              ? {
                  ...old,
                  shots: old.shots.map((shot) => {
                    const read = metas.get(shot.id);
                    return read ? { ...shot, meta: read } : shot;
                  }),
                }
              : old,
          );
      }, META_BATCH_MS);
    },
    [client],
  );
  useEvent('shots.meta', onMeta);

  const onWireless = useCallback(
    (view: WirelessView) => {
      const before = client.getQueryData<WirelessView>(KEYS.wireless);
      client.setQueryData(KEYS.wireless, view);
      // Every way there starts a list of its own. One that only comes back goes on with the same.
      if (view.stage !== before?.stage && (view.stage === 'open' || view.stage === 'closed'))
        for (const kind of ['list', 'details'])
          client.removeQueries({ queryKey: [...KEYS.shots, kind, 'wireless'] });
    },
    [client],
  );
  useEvent('wireless.changed', onWireless);

  const onSources = useCallback(
    (sources: ShotSourceView[]) => {
      const before = new Set(
        (client.getQueryData<ShotSourceView[]>(KEYS.shotSources) ?? []).map((s) => s.id),
      );
      const now = new Set(sources.map((entry) => entry.id));
      client.setQueryData(KEYS.shotSources, sources);
      for (const id of before) {
        if (now.has(id)) continue;
        client.removeQueries({ queryKey: shotList(id) });
        client.removeQueries({ queryKey: [...KEYS.shots, 'details', id] });
      }
      const added = sources.filter((entry) => entry.kind === 'card' && !before.has(entry.id));
      for (const card of added) void client.invalidateQueries({ queryKey: shotList(card.id) });
      const chosen = useUi.getState().shotSource;
      const newest = added.at(-1);
      if (newest) choose(newest.id);
      else if (chosen !== undefined && !now.has(chosen)) choose(undefined);
    },
    [client, choose],
  );
  useEvent('shots.sources', onSources);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
}

export function useSaveRecipe() {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  return useMutation({
    mutationFn: (recipe: Recipe) => call('library.save', recipe),
    onSuccess: (saved) => {
      client.setQueryData<Recipe[]>(KEYS.recipes, (recipes) =>
        recipes?.map((recipe) => (recipe.id === saved.id ? saved : recipe)),
      );
    },
    onError: (error) => {
      toast(errorText(error), 'bad');
    },
  });
}
