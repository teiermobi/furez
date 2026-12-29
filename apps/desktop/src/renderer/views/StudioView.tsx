import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { combineLooks, describeSettings, type LookStats } from '@frs/domain';
import type { ClaudeLook, LookResult } from '../../shared/api';
import { Choice } from '../components/Choice';
import { DropHere } from '../components/DropHere';
import { FilmFrame } from '../components/FilmFrame';
import { Note, Waiting } from '../components/Flow';
import { Histogram } from '../components/Histogram';
import { Icon } from '../components/icons';
import { SampleSwitch } from '../components/SampleSwitch';
import { Ticks } from '../components/Ticks';
import { Button, Crossfade, Section, Toolbar } from '../components/ui';
import { attempt, pathsOf } from '../lib/api';
import { KEYS, useInfo } from '../lib/queries';
import { nameOf, placeOf } from '../lib/places';
import { useUi } from '../lib/store';
import { useStudio } from '../lib/studio';

const PLACE = placeOf('studio');

/** Claude looks at no more than four photos per request; the local analysis takes more. */
const CLAUDE_MAX_PHOTOS = 4;
const LOCAL_MAX_PHOTOS = 40;

const CONFIDENCE = { low: 'eher unsicher', medium: 'ziemlich sicher', high: 'sicher' } as const;

interface Candidate {
  name: string;
  settings: ClaudeLook['settings'];
  advice: ClaudeLook['advice'];
  reasons: string[];
  source: 'look' | 'exif' | 'claude';
}

export function StudioView() {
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
      toast(reply.error.message, 'bad');
      return;
    }
    patch({ result: reply.value, name: reply.value.suggestion?.name ?? '' });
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

  const local: Candidate | undefined = result?.suggestion && { ...result.suggestion };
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
      toast(reply.error.message, 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.recipes });
    select(reply.value.id);
    toast(`„${reply.value.name}“ liegt jetzt in „${nameOf('library')}“`, 'good');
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
      <Toolbar title={PLACE.name} line={PLACE.line}>
        {paths.length > 0 && (
          <>
            <Button tone="quiet" onClick={() => void analyze([])}>
              Leeren
            </Button>
            <Button tone="quiet" onClick={() => void choose()}>
              Fotos hinzufügen
            </Button>
          </>
        )}
      </Toolbar>
      <div className="scroll-area min-h-0 flex-1">
        <div className="@container flex max-w-[1240px] flex-col gap-10 page pt-2 pb-16">
          <p className="max-w-[64ch] text-base text-dim">
            Die App misst Tonwerte, Farbe und Kontrast der Fotos und stellt daraus ein Rezept zusammen.
            Fujifilm-Fotos bringen ihr Rezept in den Metadaten mit.
          </p>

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
              <span className="text-lg font-medium text-chalk">Fotos hierher ziehen</span>
              <span className="pt-1 text-md text-dim">oder klicken, um sie auszuwählen</span>
              <span className="pt-5 text-sm text-faint">JPEG, HEIC, PNG, TIFF, RAF und DNG</span>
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
                  <Note tone="warn">
                    Nicht zu öffnen: {result.unreadable.join(', ')}. Am sichersten geht JPEG; aus Fotos lässt
                    sich ein Bild mit Ablage, Exportieren als JPEG sichern.
                  </Note>
                )}
                {(histogram !== undefined || stats !== undefined) && (
                  <Section title="Gemessen">
                    {histogram && <Histogram bins={histogram} />}
                    {stats && <Measurements stats={stats} />}
                  </Section>
                )}
              </div>

              <div className="flex flex-col gap-6">
                {remote && (
                  <Choice
                    label="Vorschlag"
                    value={showing}
                    options={[
                      { value: 'local', label: 'Gemessen' },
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
                        aria-label="Name des Rezepts"
                        className="field h-12 text-lg font-medium"
                        value={name}
                        maxLength={80}
                        onChange={(event) => {
                          setName(event.target.value);
                        }}
                      />
                      {candidate.source === 'exif' && (
                        <p className="text-base text-dim">
                          Dieses Foto trägt sein Rezept in den Metadaten: das ist das Rezept, mit dem es
                          entstanden ist, keine Schätzung.
                        </p>
                      )}
                      <dl className="flex flex-col text-base">
                        {describeSettings(candidate.settings).map((row) => (
                          <Fact key={row.path} label={row.label} value={row.value} />
                        ))}
                        {candidate.advice.exposureCompensation && (
                          <Fact label="Belichtung" value={candidate.advice.exposureCompensation} />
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
                          Claude ist {CONFIDENCE[claude.confidence]}.
                          {claude.corrections.length > 0 &&
                            ` Angepasst an die Kamera: ${claude.corrections.join('; ')}.`}
                        </p>
                      )}
                      <Button tone="primary" className="w-fit" onClick={() => void save()}>
                        Rezept speichern
                      </Button>
                    </div>
                  ) : analyzing ? (
                    <Waiting>Messe die Fotos …</Waiting>
                  ) : (
                    <p className="text-base text-dim">
                      {result?.photos.length === 0
                        ? 'Keines der Fotos ließ sich öffnen, darum gibt es noch nichts zu messen.'
                        : 'Aus diesen Fotos ließ sich nichts messen.'}
                    </p>
                  )}
                </Crossfade>

                {result && result.photos.length > 0 && (
                  <section className="mt-6 flex flex-col gap-3">
                    <h2 className="text-lg font-medium text-chalk">Mit Claude verfeinern</h2>
                    <p className="text-base text-dim">
                      Claude sieht sich die Fotos an
                      {paths.length > CLAUDE_MAX_PHOTOS ? ` (die ersten ${CLAUDE_MAX_PHOTOS})` : ''} und
                      schlägt ein Rezept vor. Die Fotos gehen dafür verkleinert an Anthropic.
                      {info.data &&
                        !info.data.claudeKey &&
                        ' Anmelden mit „ant auth login“ im Terminal, oder einen API-Schlüssel in den Einstellungen hinterlegen.'}
                    </p>
                    <div className="flex items-end gap-5">
                      <textarea
                        aria-label="Wunsch an Claude"
                        className="field [field-sizing:content] max-h-48 flex-1"
                        rows={1}
                        maxLength={500}
                        value={wish}
                        placeholder="Wunsch, z. B. wärmere Hauttöne"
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
                        {asking ? 'Sieht hin …' : claude ? 'Noch einmal' : 'Fragen'}
                      </Button>
                    </div>
                    {asking && <Waiting>Das dauert meist unter einer Minute.</Waiting>}
                    {claudeError && <Note tone="warn">{claudeError}</Note>}
                  </section>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <DropHere show={dropping}>Loslassen zum Messen</DropHere>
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
            aria-label={`${photo.name} entfernen`}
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
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-5 pt-3 @min-[1100px]:grid-cols-2">
      <Meter label="Helligkeit" value={stats.meanLuma} low="dunkel" high="hell" />
      <Meter label="Kontrast" value={stats.p98 - stats.p02} low="flach" high="hart" />
      <Meter label="Sättigung" value={stats.p90Chroma / METER_SCALE.chroma} low="blass" high="kräftig" />
      <Meter label="Farbstimmung" value={stats.warmth / METER_SCALE.warmth} centred low="kühl" high="warm" />
      <Meter label="Tönung" value={stats.tint / METER_SCALE.tint} centred low="Magenta" high="Grün" />
      <Meter label="Struktur" value={stats.texture / METER_SCALE.texture} low="glatt" high="körnig" />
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
