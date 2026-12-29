import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { diffSettings, type Recipe, type RecipeSettings } from '@frs/domain';
import { matchRecipe, type RecipeMatch, type ShotFormat } from '@frs/application';
import type { AppChoice, Events, ShotView } from '../../shared/api';
import { say, type Strings } from '../../shared/i18n';
import { Choice } from '../components/Choice';
import { Waiting } from '../components/Flow';
import { Icon } from '../components/icons';
import { Button, Empty, Mark, Menu, Toolbar } from '../components/ui';
import { UsbModeGuide } from '../components/UsbModeGuide';
import { Older, WithoutCable } from '../components/WithoutCable';
import { attempt, call, errorText, messageOf, useEvent } from '../lib/api';
import { formatDateTime, formatSetting, shotFacts } from '../lib/format';
import { useStrings } from '../lib/language';
import {
  KEYS,
  shotDetails,
  shotList,
  useCamera,
  useRecipes,
  useShots,
  useShotSource,
  useWireless,
} from '../lib/queries';
import { nameOf, placeOf } from '../lib/places';
import { useUi } from '../lib/store';

/*
 * The card as a contact sheet, the camera's or one in the Mac's card reader: every shot one frame, newest first,
 * grouped by day. Under each frame its file name, the formats it was saved in, and the recipe it was taken with,
 * matched against the library. The mark stands at the chosen frames, the inspector shows the last one. Nothing on the card is changed; opening in another program
 * copies the files to the Mac first.
 */

const FORMAT_ORDER: readonly ShotFormat[] = ['raw', 'jpeg', 'heif', 'tiff', 'movie'];
const FORMATS_KEY = 'frs.shotFormats';
const APP_KEY = 'frs.openWith';
/** Without a cable a large picture takes a moment: it is fetched for a shot someone stays at. */
const REST_MS = 250;

type Filter = 'all' | ShotFormat;

function savedFormats(): ShotFormat[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FORMATS_KEY) ?? '');
    if (Array.isArray(parsed)) {
      const formats = FORMAT_ORDER.filter((format) => parsed.includes(format));
      if (formats.length > 0) return formats;
    }
  } catch {
    // Nothing saved yet, or something unreadable: start with RAW.
  }
  return ['raw'];
}

function dayOf(takenAt: string | undefined, now: Date, t: Strings): string {
  if (!takenAt) return t.shots.noDate;
  const date = new Date(takenAt);
  const midnight = (value: Date): number =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (days === 0) return t.shots.today;
  if (days === 1) return t.shots.yesterday;
  return date.toLocaleDateString(t.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

export function ShotsView() {
  const t = useStrings();
  const { source, sources, ready } = useShotSource();
  const choose = useUi((state) => state.chooseShotSource);
  const wireless = useWireless();
  const isWireless = source.kind === 'wireless';
  const isClosed = isWireless && wireless.stage !== 'open';
  const shots = useShots(source.id, ready && !isClosed);
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const recipes = useRecipes();
  const camera = useCamera();
  const [chosenFilter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string[]>([]);
  /** Where a Shift range starts. */
  const [anchor, setAnchor] = useState<string>();
  /** The frame last clicked or reached by key: it carries the index and the inspector shows it. */
  const [cursor, setCursor] = useState<string>();

  /** One portion more, where a source gives its shots in portions. */
  const readOlder = useCallback(async (): Promise<void> => {
    const reply = await attempt('shots.older', { source: source.id });
    if (reply.ok) client.setQueryData(shotList(source.id), reply.value);
  }, [client, source.id]);
  const onOlder = useCallback(() => void readOlder(), [readOlder]);
  const disconnect = async (): Promise<void> => {
    toast(t.shots.withoutCable.disconnected);
    await attempt('wireless.close');
  };

  const all = useMemo(() => (isClosed ? [] : (shots.data?.shots ?? [])), [isClosed, shots.data]);
  const present = useMemo(
    () =>
      FORMAT_ORDER.filter((format) => all.some((shot) => shot.files.some((file) => file.format === format))),
    [all],
  );
  // A format the card at hand does not have would hide every shot: then all of them show.
  const filter: Filter = chosenFilter !== 'all' && present.includes(chosenFilter) ? chosenFilter : 'all';
  const visible = useMemo(
    () => (filter === 'all' ? all : all.filter((shot) => shot.files.some((file) => file.format === filter))),
    [all, filter],
  );
  const matches = useMemo(() => {
    const library = recipes.data ?? [];
    const found = new Map<string, RecipeMatch>();
    for (const shot of all) {
      const look = shot.meta?.look;
      const match = look ? matchRecipe(look.settings, library) : undefined;
      if (match) found.set(shot.id, match);
    }
    return found;
  }, [all, recipes.data]);

  // Selection follows the card: shots that are gone drop out, and the newest is shown when nothing is.
  const ids = useMemo(() => new Set(visible.map((shot) => shot.id)), [visible]);
  const kept = selected.filter((id) => ids.has(id));
  const first = visible[0];
  const current = kept.length > 0 ? kept : first ? [first.id] : [];
  const primary = cursor && current.includes(cursor) ? cursor : current[0];

  // Frames keep one click handler for good, so picking one redraws only the frames whose state changed.
  const latest = useRef({ anchor, primary, visible, ids });
  useLayoutEffect(() => {
    latest.current = { anchor, primary, visible, ids };
  });
  const pick = useCallback((id: string, mode: 'only' | 'toggle' | 'range') => {
    const now = latest.current;
    setCursor(id);
    if (mode === 'only') {
      setSelected([id]);
      setAnchor(id);
      return;
    }
    if (mode === 'toggle') {
      setSelected((before) => {
        const base = before.filter((entry) => now.ids.has(entry));
        return base.includes(id) ? base.filter((entry) => entry !== id) : [...base, id];
      });
      setAnchor(id);
      return;
    }
    const from = now.visible.findIndex((shot) => shot.id === (now.anchor ?? now.primary ?? id));
    const to = now.visible.findIndex((shot) => shot.id === id);
    if (from < 0 || to < 0) return;
    const [low, high] = from < to ? [from, to] : [to, from];
    setSelected(now.visible.slice(low, high + 1).map((shot) => shot.id));
  }, []);

  const days = useMemo(() => {
    const now = new Date();
    const groups = new Map<string, ShotView[]>();
    for (const shot of visible) {
      const day = dayOf(shot.takenAt, now, t);
      groups.set(day, [...(groups.get(day) ?? []), shot]);
    }
    return [...groups];
  }, [visible, t]);

  const sheet = useRef<HTMLDivElement>(null);
  const openerRef = useRef<() => void>(undefined);

  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!primary) return;
    if (event.key === 'a' && event.metaKey) {
      event.preventDefault();
      setSelected(visible.map((shot) => shot.id));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      openerRef.current?.();
      return;
    }
    if (event.key === 'Escape') {
      setSelected([primary]);
      return;
    }
    const next = neighbour(sheet.current, primary, event.key);
    if (!next) return;
    event.preventDefault();
    pick(next, event.shiftKey ? 'range' : 'only');
    sheet.current?.querySelector(`[data-shot="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const data = shots.data;
  const place = placeOf('shots', t);
  return (
    <div className="flex h-full flex-col">
      <Toolbar
        line={place.line}
        title={
          <>
            {place.name}
            {data?.state === 'ready' && all.length > 0 && !data.older && (
              <span className="ml-3 text-lg font-normal text-faint">{all.length}</span>
            )}
          </>
        }
      >
        {isWireless ? (
          !isClosed && (
            <>
              <span role="status" className="text-base text-dim">
                {wireless.back && (
                  <span className="animate-breathe">{t.shots.withoutCable.back[wireless.back]}</span>
                )}
              </span>
              <Button tone="quiet" onClick={() => void disconnect()}>
                {t.shots.withoutCable.disconnect}
              </Button>
            </>
          )
        ) : (
          <Button
            tone="quiet"
            disabled={shots.isFetching}
            onClick={() => {
              void shots.refetch();
            }}
          >
            {shots.isFetching && data ? t.common.reading : t.common.readAgain}
          </Button>
        )}
      </Toolbar>
      {(sources.length > 1 || present.length > 1) && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-14 gap-y-1 px-10 pb-5">
          {sources.length > 1 && (
            <Choice
              label={t.shots.readFrom}
              value={source.id}
              options={sources.map((entry) => ({
                value: entry.id,
                label: entry.name ?? t.shots[entry.kind],
              }))}
              onChange={choose}
            />
          )}
          {present.length > 1 && (
            <Choice
              label={t.shots.onlyFormat}
              value={filter}
              options={[
                { value: 'all', label: t.shots.all },
                ...present.map((format) => ({ value: format, label: t.shots.formats[format] })),
              ]}
              onChange={setFilter}
            />
          )}
        </div>
      )}

      {isClosed ? (
        <WithoutCable view={wireless} />
      ) : shots.isPending ? (
        <div className="px-10 pt-4">
          <Waiting>{t.shots.reading}</Waiting>
        </div>
      ) : shots.isError ? (
        <Empty title={t.shots.unreadable}>
          <p>{errorText(shots.error)}</p>
          <Button className="mt-4" onClick={() => void shots.refetch()}>
            {t.common.retry}
          </Button>
        </Empty>
      ) : data?.state === 'noCamera' ? (
        <Empty title={t.shots.noCameraTitle}>
          <p>{t.shots.noCameraText}</p>
          <Button
            className="mt-4"
            onClick={() => {
              choose('wireless');
            }}
          >
            {t.shots.wireless}
          </Button>
        </Empty>
      ) : data?.state === 'unavailable' ? (
        <Empty title={source.kind === 'card' ? t.shots.cardGone : t.shots.nothingToSee}>
          {data.message && say(data.message, t)}
        </Empty>
      ) : all.length === 0 ? (
        isWireless ? (
          <Empty title={t.shots.withoutCable.noneTitle}>{t.shots.withoutCable.noneText}</Empty>
        ) : source.kind === 'card' ? (
          <Empty title={t.shots.noneTitle}>
            {t.shots.noneText(source.volume ?? source.name ?? t.shots.card)}
          </Empty>
        ) : camera.data?.usbModeOk ? (
          // Measured on the X-E5: in the mode for settings the camera lists no files at all, card or not.
          <div className="scroll-area flex-1">
            <div className="page flex max-w-[790px] flex-col gap-3 pt-8 pb-16">
              <h2 className="text-lg font-medium text-chalk">{t.shots.modeTitle}</h2>
              <p className="max-w-[60ch] text-md text-dim">{t.shots.modeText}</p>
              <div className="pt-3">
                <UsbModeGuide target="cardReader" plugged />
              </div>
            </div>
          </div>
        ) : (
          <Empty title={t.shots.emptyTitle}>{t.shots.emptyText}</Empty>
        )
      ) : (
        <div key={source.id} className="flex min-h-0 flex-1">
          <div
            ref={sheet}
            tabIndex={0}
            role="listbox"
            aria-label={t.shots.list}
            aria-multiselectable="true"
            onKeyDown={onKey}
            className="scroll-area between min-w-0 flex-1 outline-none"
          >
            <div className="flex flex-col gap-11 pr-6 pb-16 pl-10">
              {days.map(([day, entries]) => (
                <section key={day} className="flex flex-col gap-3 [content-visibility:auto]">
                  <h2 className="flex items-baseline gap-3 text-base">
                    <span className="font-medium text-plain">{day}</span>
                    <span className="text-faint">{t.shots.count(entries.length)}</span>
                  </h2>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(178px,1fr))] gap-x-5 gap-y-7">
                    {entries.map((shot) => (
                      <Frame
                        key={shot.id}
                        shot={shot}
                        match={matches.get(shot.id)}
                        selected={current.includes(shot.id)}
                        primary={shot.id === primary}
                        onPick={pick}
                      />
                    ))}
                  </ul>
                </section>
              ))}
              {data?.older && <Older key={all.length} onReach={onOlder} />}
            </div>
          </div>
          <Inspector
            source={source.id}
            shots={visible.filter((shot) => current.includes(shot.id))}
            primary={visible.find((shot) => shot.id === primary)}
            matches={matches}
            openerRef={openerRef}
          />
        </div>
      )}
    </div>
  );
}

/** The frame next to `id` in the direction of an arrow key, found by position, across days. */
function neighbour(sheet: HTMLElement | null, id: string, key: string): string | undefined {
  if (!sheet) return undefined;
  const frames = [...sheet.querySelectorAll<HTMLElement>('[data-shot]')];
  const index = frames.findIndex((frame) => frame.dataset.shot === id);
  const here = frames[index];
  if (!here) return undefined;
  if (key === 'ArrowLeft') return frames[index - 1]?.dataset.shot;
  if (key === 'ArrowRight') return frames[index + 1]?.dataset.shot;
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return undefined;
  const box = here.getBoundingClientRect();
  const centre = box.left + box.width / 2;
  const down = key === 'ArrowDown';
  let best: { id: string | undefined; row: number; distance: number } | undefined;
  for (const frame of frames) {
    const other = frame.getBoundingClientRect();
    const row = down ? other.top - box.top : box.top - other.top;
    if (row < 4) continue;
    const distance = Math.abs(other.left + other.width / 2 - centre);
    if (!best || row < best.row - 4 || (Math.abs(row - best.row) <= 4 && distance < best.distance))
      best = { id: frame.dataset.shot, row, distance };
  }
  return best?.id;
}

/** What it says about the film: the library recipe, or the film simulation the camera used. */
function filmLine(
  shot: ShotView,
  match: RecipeMatch | undefined,
  t: Strings,
): { name: string; known: boolean } | undefined {
  // "≈" marks a recipe the shot comes close to but does not match exactly.
  if (match) return { name: `${match.differences > 0 ? '≈ ' : ''}${match.recipe.name}`, known: true };
  const look = shot.meta?.look;
  return look ? { name: t.values.films[look.settings.filmSimulation], known: false } : undefined;
}

/** One shot on the contact sheet: the picture, its name and formats, and the recipe. */
const Frame = memo(function Frame({
  shot,
  match,
  selected,
  primary,
  onPick,
}: {
  shot: ShotView;
  match: RecipeMatch | undefined;
  selected: boolean;
  primary: boolean;
  onPick: (id: string, mode: 'only' | 'toggle' | 'range') => void;
}) {
  const t = useStrings();
  const film = filmLine(shot, match, t);
  return (
    <li className="min-w-0">
      <button
        type="button"
        role="option"
        aria-selected={selected}
        data-shot={shot.id}
        tabIndex={-1}
        onClick={(event) => {
          onPick(shot.id, event.metaKey ? 'toggle' : event.shiftKey ? 'range' : 'only');
        }}
        className="group flex w-full flex-col gap-2.5 text-left"
      >
        <Picture
          src={shot.meta?.thumb}
          label={shot.base}
          formats={shot.files.map((file) => file.format)}
          className={`transition-opacity ${selected ? '' : 'opacity-75 group-hover:opacity-100'}`}
        />
        <span className="relative flex w-full min-w-0 flex-col pl-[11px]">
          <Mark
            on={selected}
            className={`left-0 ${film ? 'h-[34px]' : '-mt-[9px] h-4'} ${primary ? '' : 'bg-faint'}`}
          />
          <span className="flex min-w-0 items-baseline gap-2 text-sm">
            <span
              className={`truncate transition-colors ${selected ? 'text-chalk' : 'text-plain group-hover:text-chalk'}`}
            >
              {shot.base}
            </span>
            <span className="ml-auto shrink-0 text-xs text-faint">
              {shot.files.map((file) => t.shots.formats[file.format]).join(' ')}
            </span>
          </span>
          <span className={`h-[18px] truncate text-xs ${film?.known ? 'text-dim' : 'text-faint'}`}>
            {film?.name}
          </span>
        </span>
      </button>
    </li>
  );
});

/** A picture in its 3:2 frame; portrait shots stand upright in it. Fades in once loaded. */
function Picture({
  src,
  label,
  formats,
  className = '',
}: {
  src: string | undefined;
  label: string;
  formats: readonly ShotFormat[];
  className?: string;
}) {
  const t = useStrings();
  // A better picture of the same shot fades in over the one that is there.
  const [under, setUnder] = useState<string>();
  return (
    <span className={`photo relative block aspect-[3/2] w-full bg-raised ${className}`}>
      {src ? (
        <>
          {under && under !== src && (
            <img src={under} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />
          )}
          <FadeImage key={src} src={src} label={label} onShown={setUnder} />
        </>
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-sm text-faint">
          {formats.includes('movie') ? t.shots.formats.movie : ''}
        </span>
      )}
    </span>
  );
}

function FadeImage({ src, label, onShown }: { src: string; label: string; onShown?: (src: string) => void }) {
  const [ready, setReady] = useState(false);
  return (
    <img
      src={src}
      alt={label}
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={() => {
        setReady(true);
      }}
      onTransitionEnd={() => onShown?.(src)}
      className={`absolute inset-0 size-full object-contain transition-opacity ${ready ? 'opacity-100' : 'opacity-0'}`}
    />
  );
}

/** `value` once it has stayed the same for a moment. */
function useRested(value: string | undefined, moment: number): string | undefined {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setRested(value);
    }, moment);
    return () => {
      clearTimeout(timer);
    };
  }, [value, moment]);
  return rested;
}

/** The chosen shots: the large picture, how it was taken, the film, and where to open it. */
function Inspector({
  source,
  shots,
  primary,
  matches,
  openerRef,
}: {
  source: string;
  shots: readonly ShotView[];
  primary: ShotView | undefined;
  matches: ReadonlyMap<string, RecipeMatch>;
  openerRef: RefObject<(() => void) | undefined>;
}) {
  const t = useStrings();
  // Going through the frames by key asks only for the one it ends at.
  const rested = useRested(primary?.id, source === 'wireless' ? REST_MS : 0);
  const details = useQuery({
    queryKey: shotDetails(source, primary?.id),
    queryFn: () => call('shots.details', { source, id: primary?.id ?? '' }),
    enabled: primary !== undefined && shots.length === 1 && rested === primary.id,
    staleTime: Infinity,
  });
  if (!primary) return null;
  const single = shots.length <= 1;
  const meta = details.data?.meta ?? primary.meta;
  const facts = meta?.facts && shotFacts(meta.facts, t);
  const factLine = facts
    ? [facts.exposure, facts.aperture, facts.iso, facts.focal, facts.compensation].filter(Boolean)
    : [];
  return (
    <aside
      aria-label={t.shots.selected}
      className="scroll-area flex w-[clamp(320px,28vw,400px)] shrink-0 flex-col gap-9 pr-[30px] pb-10 pl-4"
    >
      {single ? (
        <div className="relative">
          <Picture
            src={meta?.thumb}
            label={primary.base}
            formats={primary.files.map((file) => file.format)}
          />
          {details.data?.preview && (
            <span className="absolute inset-0">
              <FadeImage key={details.data.preview} src={details.data.preview} label={primary.base} />
            </span>
          )}
        </div>
      ) : (
        <Stack shots={shots} />
      )}

      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-medium text-chalk">
          {single ? primary.base : t.shots.count(shots.length)}
        </h2>
        {single && primary.takenAt && (
          <p className="text-base text-dim">{formatDateTime(primary.takenAt, t)}</p>
        )}
        {single && factLine.length > 0 && (
          <p className="mt-2 flex flex-wrap gap-x-4 text-base text-chalk">
            {factLine.map((fact, index) => (
              <span key={fact} className={index === 0 ? 'text-accent' : ''}>
                {fact}
              </span>
            ))}
          </p>
        )}
        {single && facts?.lens && <p className="text-base text-dim">{facts.lens}</p>}
      </header>

      <OpenSection source={source} shots={shots} openerRef={openerRef} />

      {single && <TakenWith shot={primary} match={matches.get(primary.id)} />}
    </aside>
  );
}

/** Several shots chosen: the first four side by side. */
function Stack({ shots }: { shots: readonly ShotView[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {shots.slice(0, 4).map((shot) => (
        <Picture
          key={shot.id}
          src={shot.meta?.thumb}
          label={shot.base}
          formats={shot.files.map((file) => file.format)}
        />
      ))}
    </div>
  );
}

/** The film the shot was taken with: the library recipe, a close one, or the camera's own settings to adopt. */
function TakenWith({ shot, match }: { shot: ShotView; match: RecipeMatch | undefined }) {
  const t = useStrings();
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const select = useUi((state) => state.select);
  const go = useUi((state) => state.go);
  const [busy, setBusy] = useState(false);
  const look = shot.meta?.look;

  const adopt = async (): Promise<void> => {
    if (!look) return;
    setBusy(true);
    const name = t.recipe.fromPhoto(t.values.films[look.settings.filmSimulation], shot.base);
    const photo = `${shot.base}${look.camera ? ` (Fujifilm ${look.camera})` : ''}`;
    const reply = await attempt('library.fromLook', {
      name,
      settings: look.settings,
      advice: look.advice,
      notes: shot.takenAt
        ? t.shots.adoptedFromAt(photo, formatDateTime(shot.takenAt, t))
        : t.shots.adoptedFrom(photo),
      source: 'exif',
    });
    setBusy(false);
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.recipes });
    toast(t.library.kept(name, nameOf('library', t)), 'good');
  };
  const show = (recipe: Recipe): void => {
    select(recipe.id);
    go('library');
  };

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm text-faint">{t.shots.takenWith}</h3>
      {!look ? (
        <p className="text-base text-dim">{shot.meta ? t.shots.noRecipe : t.shots.beingRead}</p>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <span className="text-md font-medium text-chalk">
              {match ? match.recipe.name : t.values.films[look.settings.filmSimulation]}
            </span>
            <span className="text-base text-dim">
              {!match
                ? t.shots.unknownRecipe
                : match.differences === 0
                  ? t.shots.sameRecipe
                  : t.shots.nearRecipe(differences(match.recipe.settings, look.settings, t))}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {match && (
              <Button
                onClick={() => {
                  show(match.recipe);
                }}
              >
                {t.shots.showRecipe}
              </Button>
            )}
            {(!match || match.differences > 0) && (
              <Button disabled={busy} onClick={() => void adopt()}>
                {busy ? t.shots.adopting : t.shots.adopt}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** "Sharpness +1 instead of 0, Highlights −1 instead of 0": what the shot was taken with, against the recipe. */
function differences(recipe: RecipeSettings, shot: RecipeSettings, t: Strings): string {
  return diffSettings(recipe, shot)
    .map((change) =>
      t.shots.difference(
        t.values.settings[change.path],
        formatSetting(change.path, change.after, t),
        formatSetting(change.path, change.before, t),
      ),
    )
    .join(', ');
}

/** "Loading 2 of 5 … 40 %": what is under way, as far as the source tells. */
function copyLine(progress: Events['shots.copy'] | undefined, t: Strings): string {
  if (!progress) return t.shots.copying;
  const { done, total, part } = progress;
  const at = Math.min(done + 1, total);
  if (part === undefined) return total > 1 ? t.shots.copyingOf(at, total) : t.shots.copying;
  const percent = part.toLocaleString(t.locale, { style: 'percent' });
  return total > 1 ? t.shots.copyingPartOf(at, total, percent) : t.shots.copyingPart(percent);
}

/** Which formats to open, in which program; the files are copied to the Mac first. */
function OpenSection({
  source,
  shots,
  openerRef,
}: {
  source: string;
  shots: readonly ShotView[];
  openerRef: RefObject<(() => void) | undefined>;
}) {
  const t = useStrings();
  const toast = useUi((state) => state.toast);
  const [chosen, setChosen] = useState<ShotFormat[]>(savedFormats);
  const [preferred, setPreferred] = useState(() => localStorage.getItem(APP_KEY) ?? undefined);
  const [progress, setProgress] = useState<Events['shots.copy']>();
  const [busy, setBusy] = useState(false);

  const present = FORMAT_ORDER.filter((format) =>
    shots.some((shot) => shot.files.some((file) => file.format === format)),
  );
  const fallback = shots[0]?.files[0]?.format;
  const wanted = present.filter((format) => chosen.includes(format));
  const formats = wanted.length > 0 ? wanted : fallback ? [fallback] : [];
  const files = shots.flatMap((shot) => {
    const own = shot.files.filter((file) => formats.includes(file.format));
    return own.length > 0 ? own : shot.files.slice(0, 1);
  });

  const apps = useQuery({
    queryKey: [...KEYS.shots, 'apps', formats.join(',')],
    queryFn: () => call('shots.apps', { formats }),
    enabled: formats.length > 0,
    staleTime: Infinity,
  });
  const list = apps.data ?? [];
  const main = list.find((entry) => entry.path === preferred) ?? list[0];

  const onCopy = useCallback((event: Events['shots.copy']) => {
    setProgress(event);
  }, []);
  useEvent('shots.copy', onCopy);

  const toggle = (format: ShotFormat): void => {
    const next = chosen.includes(format) ? chosen.filter((entry) => entry !== format) : [...chosen, format];
    const ordered = FORMAT_ORDER.filter((entry) => next.includes(entry));
    if (ordered.length === 0) return;
    setChosen(ordered);
    localStorage.setItem(FORMATS_KEY, JSON.stringify(ordered));
  };

  const open = async (target: AppChoice | undefined): Promise<void> => {
    if (busy || formats.length === 0) return;
    if (target) {
      setPreferred(target.path);
      localStorage.setItem(APP_KEY, target.path);
    }
    setBusy(true);
    setProgress(undefined);
    const reply = await attempt('shots.open', {
      source,
      ids: shots.map((shot) => shot.id),
      formats,
      ...(target ? { app: target.path } : {}),
    });
    setBusy(false);
    setProgress(undefined);
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    const opened = reply.value.files.length;
    toast(target ? t.shots.openedFilesIn(opened, target.name) : t.shots.openedFiles(opened), 'good');
  };
  const download = async (): Promise<void> => {
    if (busy || formats.length === 0) return;
    setBusy(true);
    setProgress(undefined);
    const reply = await attempt('shots.download', { source, ids: shots.map((shot) => shot.id), formats });
    setBusy(false);
    setProgress(undefined);
    if (!reply.ok) toast(messageOf(reply.error), 'bad');
    else if (reply.value.files.length > 0) toast(t.shots.downloaded(reply.value.files.length), 'good');
  };
  const reveal = async (): Promise<void> => {
    if (busy || formats.length === 0) return;
    setBusy(true);
    setProgress(undefined);
    const reply = await attempt('shots.reveal', { source, ids: shots.map((shot) => shot.id), formats });
    setBusy(false);
    setProgress(undefined);
    if (!reply.ok) toast(messageOf(reply.error), 'bad');
  };
  useEffect(() => {
    openerRef.current = () => void open(main);
  });

  const label = busy
    ? copyLine(progress, t)
    : main
      ? t.shots.openIn(main.name.replace(/^Adobe /, ''))
      : t.shots.open;

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm text-faint">{t.shots.open}</h3>
      {present.length > 1 && (
        <div className="flex flex-wrap gap-x-5" role="group" aria-label={t.shots.formatsLabel}>
          {present.map((format) => {
            const on = formats.includes(format);
            return (
              <button
                key={format}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  toggle(format);
                }}
                className={`relative h-9 pl-[11px] text-base transition-colors ${on ? 'text-chalk' : 'text-faint hover:text-plain'}`}
              >
                <Mark on={on} className="left-0 h-4" />
                {t.shots.formats[format]}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-1">
        <Button
          tone="primary"
          className="min-w-0 flex-1 px-4"
          disabled={busy}
          onClick={() => void open(main)}
        >
          <span className="truncate">{label}</span>
        </Button>
        {list.length > 1 && (
          <Menu
            ariaLabel={t.shots.openWith}
            label={<Icon name="down" size={18} />}
            items={list.map((entry) => ({
              label: entry.name,
              ...(entry.isDefault ? { hint: t.shots.standard } : {}),
              onSelect: () => void open(entry),
            }))}
          />
        )}
      </div>
      <Button disabled={busy} onClick={() => void download()}>
        {t.shots.download}
      </Button>
      {busy && progress && progress.total > 1 ? (
        <Button tone="quiet" className="-ml-3 w-fit" onClick={() => void attempt('shots.stop', { source })}>
          {t.common.cancel}
        </Button>
      ) : (
        <Button tone="quiet" className="-ml-3 w-fit" disabled={busy} onClick={() => void reveal()}>
          {t.shots.reveal}
        </Button>
      )}
      <p className="text-sm text-faint">{t.shots.copyNote(files.length)}</p>
    </section>
  );
}
