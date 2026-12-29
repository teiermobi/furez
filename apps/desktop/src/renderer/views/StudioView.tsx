import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { combineLooks, describeSettings, type LookStats } from '@frs/domain';
import type { ClaudeLook, LookResult } from '../../shared/api';
import { say } from '../../shared/i18n';
import { Choice } from '../components/Choice';
import { DropHere } from '../components/DropHere';
import { FilmFrame } from '../components/FilmFrame';
import { Note, Waiting } from '../components/Flow';
import { Histogram } from '../components/Histogram';
import { Icon } from '../components/icons';
import { SampleSwitch } from '../components/SampleSwitch';
import { Ticks } from '../components/Ticks';
import { Button, Crossfade, Section, Toolbar } from '../components/ui';
import { attempt, messageOf, pathsOf } from '../lib/api';
import { strings, useStrings } from '../lib/language';
import { KEYS, useInfo } from '../lib/queries';
import { nameOf, placeOf } from '../lib/places';
import { useUi } from '../lib/store';
import { useStudio } from '../lib/studio';

/** Claude looks at no more than four photos per request; the local analysis takes more. */
const CLAUDE_MAX_PHOTOS = 4;
const LOCAL_MAX_PHOTOS = 40;

interface Candidate {
  name: string;
  settings: ClaudeLook['settings'];
  advice: ClaudeLook['advice'];
  /** In the language of the window. */
  reasons: string[];
  source: 'look' | 'exif' | 'claude';
}

export function StudioView() {
  const t = useStrings();
  const client = useQueryClient();
  const info = useInfo();
  const toast = useUi((state) => state.toast);
  const select = useUi((state) => state.select);
  const go = useUi((state) => state.go);
  const { paths, result, analyzing, claude, asking, claudeError, wish, showing, name, patch } = useStudio();
  const setWish = (value: string): void => {
    patch({ wish: value });
  };
  const setShowing = (value: 'local' | 'claude'): void => {
    patch({ showing: value });
  };
  const setName = (value: string): void => {
    patch({ name: value });
  };
  const [dropping, setDropping] = useState(false);

  const analyze = async (next: string[]): Promise<void> => {
    const unique = [...new Set(next)].slice(0, LOCAL_MAX_PHOTOS);
    const ticket = useStudio.getState().ticket + 1;
    patch({ ticket, paths: unique, claude: undefined, claudeError: undefined, showing: 'local' });
    if (unique.length === 0) {
      patch({ result: undefined, analyzing: false });
      return;
    }
    patch({ analyzing: true });
    const reply = await attempt('photos.analyze', { paths: unique });
    if (useStudio.getState().ticket !== ticket) return;
    patch({ analyzing: false });
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    patch({ result: reply.value, name: say(reply.value.suggestion?.name ?? '', strings()) });
  };
  const choose = async (): Promise<void> => {
    const reply = await attempt('photos.choose', { kind: 'photos' });
    if (reply.ok && reply.value.length > 0) await analyze([...paths, ...reply.value]);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDropping(false);
    const dropped = pathsOf(event.dataTransfer.files);
    if (dropped.length > 0) void analyze([...paths, ...dropped]);
  };
  const askClaude = async (): Promise<void> => {
    const ticket = useStudio.getState().ticket;
    patch({ asking: true, claudeError: undefined });
    const trimmed = wish.trim();
    const reply = await attempt('claude.suggest', {
      paths: paths.slice(0, CLAUDE_MAX_PHOTOS),
      ...(trimmed ? { wish: trimmed } : {}),
    });
    // The photos changed while Claude was looking: the answer belongs to photos that are no longer here.
    if (useStudio.getState().ticket !== ticket) {
      patch({ asking: false });
      return;
    }
    if (!reply.ok) {
      patch({ asking: false, claudeError: reply.error.message });
      return;
    }
    patch({ asking: false, claude: reply.value, showing: 'claude', name: reply.value.name });
  };

  // The measurement speaks German wherever it is kept; Claude already answers in the language of the app.
  const local: Candidate | undefined = result?.suggestion && {
    ...result.suggestion,
    name: say(result.suggestion.name, t),
    advice: {
      ...result.suggestion.advice,
      ...(result.suggestion.advice.exposureCompensation
        ? { exposureCompensation: say(result.suggestion.advice.exposureCompensation, t) }
        : {}),
    },
    reasons: result.suggestion.reasons.map((reason) => say(reason, t)),
  };
  const remote: Candidate | undefined = claude && { ...claude, source: 'claude' };
  const candidate = showing === 'claude' && remote ? remote : local;

  const save = async (): Promise<void> => {
    if (!candidate) return;
    const reply = await attempt('library.fromLook', {
      name: name.trim() || candidate.name,
      settings: candidate.settings,
      advice: candidate.advice,
      notes: candidate.reasons.join('\n'),
      source: candidate.source,
    });
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.recipes });
    select(reply.value.id);
    toast(t.library.kept(reply.value.name, nameOf('library', t)), 'good');
    go('library');
  };

  // Development only (removed from builds): lets an automated driver hand over paths, which no native dialog allows.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const onAnalyze = (event: Event): void => {
      void analyze((event as CustomEvent<string[]>).detail);
    };
    window.addEventListener('frs:dev-analyze', onAnalyze);
    return () => {
      window.removeEventListener('frs:dev-analyze', onAnalyze);
    };
  });

  const histogram = useMemo(() => averageHistogram(result), [result]);
  const stats = useMemo(() => averageStats(result), [result]);
  const place = placeOf('studio', t);

  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDropping(false);
      }}
      onDrop={onDrop}
    >
      <Toolbar title={place.name} line={place.line}>
        {paths.length > 0 && (
          <>
            <Button tone="quiet" onClick={() => void analyze([])}>
              {t.studio.clear}
            </Button>
            <Button tone="quiet" onClick={() => void choose()}>
              {t.studio.add}
            </Button>
          </>
        )}
      </Toolbar>
      <div className="scroll-area min-h-0 flex-1">
        <div className="@container flex max-w-[1240px] flex-col gap-10 page pt-2 pb-16">
          <p className="max-w-[64ch] text-base text-dim">{t.studio.intro}</p>

          {paths.length === 0 ? (
            <button
              type="button"
              onClick={() => void choose()}
              className="group flex h-[min(420px,56vh)] flex-col items-center justify-center text-center"
            >
              <Icon
                name="picture"
                size={96}
                line={1.75}
                className="mb-7 text-faint transition-colors group-hover:text-accent"
              />
              <span className="text-lg font-medium text-chalk">{t.studio.dropTitle}</span>
              <span className="pt-1 text-md text-dim">{t.studio.dropText}</span>
              <span className="pt-5 text-sm text-faint">{t.studio.dropFormats}</span>
            </button>
          ) : (
            <div className="grid grid-cols-1 items-start gap-x-14 gap-y-12 @min-[760px]:grid-cols-[minmax(0,1fr)_minmax(0,480px)]">
              <div className="flex flex-col gap-10">
                <ContactSheet
                  result={result}
                  pending={paths.length}
                  analyzing={analyzing}
                  onRemove={(path) => void analyze(paths.filter((entry) => entry !== path))}
                />
                {result?.unreadable && result.unreadable.length > 0 && (
                  <Note tone="warn">{t.studio.unreadable(result.unreadable.join(', '))}</Note>
                )}
                {(histogram !== undefined || stats !== undefined) && (
                  <Section title={t.studio.measured}>
                    {histogram && <Histogram bins={histogram} />}
                    {stats && <Measurements stats={stats} />}
                  </Section>
                )}
              </div>

              <div className="flex flex-col gap-6">
                {remote && (
                  <Choice
                    label={t.studio.suggestion}
                    value={showing}
                    options={[
                      { value: 'local', label: t.studio.measured },
                      { value: 'claude', label: 'Claude' },
                    ]}
                    onChange={(value) => {
                      setShowing(value);
                      setName((value === 'claude' ? remote.name : local?.name) ?? '');
                    }}
                  />
                )}
                <Crossfade id={candidate ? `${showing}-${candidate.name}` : analyzing ? 'wait' : 'nothing'}>
                  {candidate ? (
                    <div className="flex flex-col gap-7">
                      <div className="flex flex-col gap-2">
                        <FilmFrame settings={candidate.settings} className="block aspect-[3/2] w-full" />
                        <SampleSwitch />
                      </div>
                      <input
                        aria-label={t.recipe.name}
                        className="field h-12 text-lg font-medium"
                        value={name}
                        maxLength={80}
                        onChange={(event) => {
                          setName(event.target.value);
                        }}
                      />
                      {candidate.source === 'exif' && <p className="text-base text-dim">{t.studio.exact}</p>}
                      <dl className="flex flex-col text-base">
                        {describeSettings(candidate.settings, t).map((row) => (
                          <Fact key={row.path} label={row.label} value={row.value} />
                        ))}
                        {candidate.advice.exposureCompensation && (
                          <Fact label={t.recipe.exposure} value={candidate.advice.exposureCompensation} />
                        )}
                      </dl>
                      {candidate.reasons.length > 0 && (
                        <ul className="flex flex-col gap-2.5">
                          {candidate.reasons.map((reason) => (
                            <li key={reason} className="text-base text-dim">
                              {reason}
                            </li>
                          ))}
                        </ul>
                      )}
                      {showing === 'claude' && claude && (
                        <p className="text-sm text-faint">
                          {t.studio.confidence[claude.confidence]}
                          {claude.corrections.length > 0 &&
                            ` ${t.studio.corrected(claude.corrections.map((entry) => say(entry, t)).join('; '))}`}
                        </p>
                      )}
                      <Button tone="primary" className="w-fit" onClick={() => void save()}>
                        {t.slots.saveRecipe}
                      </Button>
                    </div>
                  ) : analyzing ? (
                    <Waiting>{t.studio.measuring}</Waiting>
                  ) : (
                    <p className="text-base text-dim">
                      {result?.photos.length === 0 ? t.studio.nothingOpened : t.studio.nothingMeasured}
                    </p>
                  )}
                </Crossfade>

                {result && result.photos.length > 0 && (
                  <section className="mt-6 flex flex-col gap-3">
                    <h2 className="text-lg font-medium text-chalk">{t.studio.refine}</h2>
                    <p className="text-base text-dim">
                      {paths.length > CLAUDE_MAX_PHOTOS
                        ? t.studio.refineTextFirst(CLAUDE_MAX_PHOTOS)
                        : t.studio.refineText}
                      {info.data && !info.data.claudeKey && ` ${t.studio.signIn}`}
                    </p>
                    <div className="flex items-end gap-5">
                      <textarea
                        aria-label={t.studio.wish}
                        className="field [field-sizing:content] max-h-48 flex-1"
                        rows={1}
                        maxLength={500}
                        value={wish}
                        placeholder={t.studio.wishHint}
                        onChange={(event) => {
                          setWish(event.target.value);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !asking) {
                            event.preventDefault();
                            void askClaude();
                          }
                        }}
                      />
                      <Button disabled={asking || paths.length === 0} onClick={() => void askClaude()}>
                        {asking ? t.studio.asking : claude ? t.studio.askAgain : t.studio.ask}
                      </Button>
                    </div>
                    {asking && <Waiting>{t.studio.askingText}</Waiting>}
                    {claudeError && <Note tone="warn">{say(claudeError, t)}</Note>}
                  </section>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <DropHere show={dropping}>{t.studio.drop}</DropHere>
    </div>
  );
}

function ContactSheet({
  result,
  pending,
  analyzing,
  onRemove,
}: {
  result: LookResult | undefined;
  pending: number;
  analyzing: boolean;
  onRemove: (path: string) => void;
}) {
  const t = useStrings();
  const photos = result?.photos ?? [];
  const placeholders = analyzing ? Math.max(0, pending - photos.length) : 0;
  // One photo is shown large, as the reference it is; several sit side by side on a contact sheet.
  const single = photos.length + placeholders === 1;
  return (
    <div className={single ? 'flex' : 'grid grid-cols-3 gap-x-4 gap-y-6'}>
      {photos.map((photo) => (
        <figure key={photo.path} className="group relative flex min-w-0 flex-col gap-2">
          <img
            src={photo.thumbnail}
            alt={photo.name}
            className={`photo block bg-raised ${single ? 'max-h-[420px] w-auto max-w-full object-contain' : 'aspect-[3/2] w-full object-cover'}`}
            draggable={false}
          />
          <figcaption className="truncate text-sm text-faint">{photo.name}</figcaption>
          <button
            type="button"
            aria-label={t.studio.removePhoto(photo.name)}
            onClick={() => {
              onRemove(photo.path);
            }}
            className="absolute top-2 right-2 flex size-8 items-center justify-center rounded-full bg-black/80 text-plain opacity-0 transition-opacity group-hover:opacity-100 hover:text-chalk focus-visible:opacity-100"
          >
            <Icon name="close" size={16} />
          </button>
        </figure>
      ))}
      {Array.from({ length: placeholders }, (_, index) => (
        <div key={index} className="aspect-[3/2] w-full animate-breathe rounded-xs bg-raised" />
      ))}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-1.5">
      <dt className="text-plain">{label}</dt>
      <dd className="text-right text-dim">{value}</dd>
    </div>
  );
}

/** One measured property on the exposure scale; the numbers behind it would tell nobody anything. */
function Meter({
  label,
  value,
  centred,
  low,
  high,
}: {
  label: string;
  value: number;
  centred?: boolean;
  low: string;
  high: string;
}) {
  const at = centred ? (value + 1) / 2 : value;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-base text-plain">{label}</span>
      <Ticks steps={20} at={at} {...(centred ? { zero: 0.5 } : {})} className="h-5" />
      <span className="flex justify-between text-sm text-faint">
        <span>{low}</span>
        <span>{high}</span>
      </span>
    </div>
  );
}

/** Scales that turn the raw measurements into −1…1 or 0…1 for the meters. */
const METER_SCALE = { chroma: 0.45, warmth: 0.12, tint: 0.06, texture: 0.09 } as const;

function Measurements({ stats }: { stats: LookStats }) {
  const { light, contrast, saturation, warmth, tint, texture } = useStrings().studio.meters;
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-5 pt-3 @min-[1100px]:grid-cols-2">
      <Meter {...light} value={stats.meanLuma} />
      <Meter {...contrast} value={stats.p98 - stats.p02} />
      <Meter {...saturation} value={stats.p90Chroma / METER_SCALE.chroma} />
      <Meter {...warmth} value={stats.warmth / METER_SCALE.warmth} centred />
      <Meter {...tint} value={stats.tint / METER_SCALE.tint} centred />
      <Meter {...texture} value={stats.texture / METER_SCALE.texture} />
    </div>
  );
}

function averageHistogram(result: LookResult | undefined): number[] | undefined {
  const histograms = result?.photos.map((photo) => photo.histogram).filter((bins) => bins.length > 0) ?? [];
  const [first] = histograms;
  if (!first) return undefined;
  return first.map(
    (_, index) => histograms.reduce((sum, bins) => sum + (bins[index] ?? 0), 0) / histograms.length,
  );
}

function averageStats(result: LookResult | undefined): LookStats | undefined {
  return combineLooks(result?.photos.flatMap((photo) => (photo.stats ? [photo.stats] : [])) ?? []);
}
