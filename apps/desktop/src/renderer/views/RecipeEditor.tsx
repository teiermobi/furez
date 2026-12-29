import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  acceptsMonochromaticColor,
  DR_PRIORITY_NAMES,
  DYNAMIC_RANGE_NAMES,
  DYNAMIC_RANGE_PRIORITIES,
  DYNAMIC_RANGES,
  EFFECT_LEVELS,
  EFFECT_NAMES,
  FILM_NAMES,
  formatKelvin,
  isMonochrome,
  KELVIN,
  RANGES,
  WHITE_BALANCE_MODES,
  WHITE_BALANCE_NAMES,
  type Recipe,
  type RecipeSettings,
  type WhiteBalanceMode,
} from '@frs/domain';
import { ChoiceRow } from '../components/Choice';
import { FilmStrip } from '../components/FilmStrip';
import { Icon } from '../components/icons';
import { Loupe } from '../components/Loupe';
import { Scale } from '../components/Scale';
import { SignatureEditor } from '../components/SignatureEditor';
import { SlotPicker } from '../components/SlotPicker';
import { Button, Field, IconButton, Menu, Section, Sheet } from '../components/ui';
import { WbGrid } from '../components/WbGrid';
import { attempt, call, errorText } from '../lib/api';
import { SOURCE_NAMES } from '../lib/format';
import { KEYS } from '../lib/queries';
import { nameOf } from '../lib/places';
import { useUi } from '../lib/store';

const SAVE_DELAY_MS = 450;
/** Changes closer together than this are one step to undo: a whole drag along a scale, a word typed. */
const UNDO_PAUSE_MS = 700;
const UNDO_LIMIT = 200;
/** The scale moves in 100 K steps; the camera stores 10 K steps, imported values keep theirs. */
const KELVIN_UI_STEP = 100;

const effects = EFFECT_LEVELS.map((value) => ({ value, label: EFFECT_NAMES[value] }));
const priorities = DYNAMIC_RANGE_PRIORITIES.map((value) => ({ value, label: DR_PRIORITY_NAMES[value] }));
const ranges = DYNAMIC_RANGES.map((value) => ({ value, label: DYNAMIC_RANGE_NAMES[value] }));
const sizes = [
  { value: 'small', label: 'Klein' },
  { value: 'large', label: 'Groß' },
] as const;
/** Custom white balances depend on a reference shot in the camera; a recipe cannot carry them. */
const WB_CHOICES = WHITE_BALANCE_MODES.filter((mode) => !mode.startsWith('custom'));

/** What can be undone in one recipe, and how it looked when it was first opened. */
interface History {
  opened: Recipe;
  past: Recipe[];
  future: Recipe[];
}
/** Kept for the session, so switching to the camera and back does not forget what can be undone. */
const histories = new Map<string, History>();

const same = (a: Recipe, b: Recipe): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Text fields keep their own undo; ⌘Z there belongs to the text. */
function typingIn(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest('input, textarea, select, [contenteditable="true"]') !== null
  );
}

export function RecipeEditor({ recipe }: { recipe: Recipe }) {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const select = useUi((state) => state.select);
  const startWrite = useUi((state) => state.startWrite);
  const [draft, setDraft] = useState(recipe);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const saved = useRef(JSON.stringify(recipe));
  const latest = useRef(recipe);
  const [history, setHistory] = useState<History>(
    () => histories.get(recipe.id) ?? { opened: recipe, past: [], future: [] },
  );
  const lastEdit = useRef(0);
  useEffect(() => {
    histories.set(recipe.id, history);
  }, [recipe.id, history]);

  const persist = useCallback(
    async (value: Recipe): Promise<boolean> => {
      const json = JSON.stringify(value);
      if (json === saved.current || value.name.trim() === '') return true;
      const reply = await attempt('library.save', value);
      if (!reply.ok) {
        toast(reply.error.message, 'bad');
        return false;
      }
      saved.current = json;
      client.setQueryData<Recipe[]>(KEYS.recipes, (list) =>
        list?.map((entry) => (entry.id === reply.value.id ? reply.value : entry)),
      );
      return true;
    },
    [client, toast],
  );

  // Autosave shortly after the last change, and once more when the editor closes.
  useEffect(() => {
    const timer = setTimeout(() => void persist(draft), SAVE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, persist]);
  useEffect(
    () => () => {
      void persist(latest.current);
    },
    [persist],
  );

  const show = (next: Recipe): void => {
    latest.current = next;
    setDraft(next);
    // The list follows at once; the file follows after the pause.
    client.setQueryData<Recipe[]>(KEYS.recipes, (list) =>
      list?.map((entry) => (entry.id === next.id ? next : entry)),
    );
  };
  const change = (next: Recipe): void => {
    const before = latest.current;
    const now = Date.now();
    const pause = now - lastEdit.current > UNDO_PAUSE_MS;
    lastEdit.current = now;
    setHistory((steps) => ({
      ...steps,
      past: pause ? [...steps.past, before].slice(-UNDO_LIMIT) : steps.past,
      future: [],
    }));
    show(next);
  };
  const undo = (): void => {
    const previous = history.past.at(-1);
    if (!previous) return;
    const current = latest.current;
    lastEdit.current = 0;
    setHistory((steps) => ({ ...steps, past: steps.past.slice(0, -1), future: [...steps.future, current] }));
    show(previous);
  };
  const redo = (): void => {
    const next = history.future.at(-1);
    if (!next) return;
    const current = latest.current;
    lastEdit.current = 0;
    setHistory((steps) => ({ ...steps, past: [...steps.past, current], future: steps.future.slice(0, -1) }));
    show(next);
  };
  const changedSinceOpened = !same(history.opened, draft);
  const revert = (): void => {
    if (!changedSinceOpened) return;
    const current = latest.current;
    lastEdit.current = 0;
    setHistory((steps) => ({ ...steps, past: [...steps.past, current], future: [] }));
    show(history.opened);
  };
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.metaKey || event.key.toLowerCase() !== 'z' || typingIn(event.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });
  const settings = draft.settings;
  const set = (patch: Partial<RecipeSettings>): void => {
    change({ ...draft, settings: { ...settings, ...patch } });
  };

  const mono = isMonochrome(settings.filmSimulation);
  const priority = settings.dynamicRangePriority !== 'off';
  const kelvinMode = settings.whiteBalance.mode === 'kelvin';

  const write = async (slot: Parameters<typeof startWrite>[0]): Promise<void> => {
    if (await persist(latest.current)) startWrite(slot, draft.id);
  };
  const duplicate = async (): Promise<void> => {
    await persist(latest.current);
    const reply = await attempt('library.duplicate', { id: draft.id });
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.recipes });
    if (reply.value) select(reply.value.id);
    toast('Rezept dupliziert', 'good');
  };
  const exportAs = async (format: 'fujirecipe' | 'ofr' | 'text' | 'pdf'): Promise<void> => {
    await persist(latest.current);
    const reply = await attempt('library.export', { ids: [draft.id], format });
    if (reply.ok) toast(format === 'pdf' ? 'PDF gesichert' : 'Exportiert', 'good');
    else if (reply.error.kind !== 'CANCELLED') toast(reply.error.message, 'bad');
  };
  const remove = async (): Promise<void> => {
    setConfirmDelete(false);
    saved.current = JSON.stringify(latest.current); // nothing left to save
    try {
      await call('library.remove', { id: draft.id });
      select(undefined);
      await client.invalidateQueries({ queryKey: KEYS.recipes });
      toast(`„${draft.name}“ gelöscht`);
    } catch (error) {
      toast(errorText(error), 'bad');
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="drag flex shrink-0 items-center justify-end gap-0.5 px-8 pt-9 pb-4 min-[1240px]:px-10">
        <IconButton label="Rückgängig" title="Rückgängig (⌘Z)" disabled={!canUndo} onClick={undo}>
          <Icon name="undo" />
        </IconButton>
        <IconButton label="Wiederholen" title="Wiederholen (⇧⌘Z)" disabled={!canRedo} onClick={redo}>
          <Icon name="redo" />
        </IconButton>
        <IconButton
          label={draft.favorite ? 'Kein Favorit mehr' : 'Als Favorit markieren'}
          aria-pressed={draft.favorite}
          onClick={() => {
            change({ ...draft, favorite: !draft.favorite });
          }}
        >
          <Icon name="star" fill={draft.favorite} className={draft.favorite ? 'text-accent' : ''} />
        </IconButton>
        <Menu
          label="Exportieren"
          items={[
            {
              label: 'Rezeptdatei',
              hint: '.fujirecipe, zum Weitergeben',
              onSelect: () => void exportAs('fujirecipe'),
            },
            {
              label: 'Open Fuji Recipe',
              hint: 'JSON für andere Apps',
              onSelect: () => void exportAs('ofr'),
            },
            { label: 'Text', hint: 'Zum Teilen in Foren', onSelect: () => void exportAs('text') },
            {
              label: 'PDF-Spickzettel',
              hint: 'A4, zum Ausdrucken',
              onSelect: () => void exportAs('pdf'),
            },
          ]}
        />
        <Menu
          label={<Icon name="more" />}
          ariaLabel="Weitere Aktionen"
          items={[
            {
              label: 'Änderungen verwerfen',
              hint: 'Zurück zum Stand beim Öffnen',
              disabled: !changedSinceOpened,
              onSelect: revert,
            },
            { label: 'Duplizieren', onSelect: () => void duplicate() },
            {
              label: 'Löschen …',
              onSelect: () => {
                setConfirmDelete(true);
              },
            },
          ]}
        />
        <span className="w-2" />
        <SlotPicker
          disabled={draft.name.trim() === ''}
          onPick={(slot) => {
            void write(slot);
          }}
        />
      </div>
      <div className="scroll-area @container min-h-0 flex-1">
        <div className="grid grid-cols-1 gap-x-14 pt-2 pr-[22px] pb-20 pl-8 min-[1240px]:pr-[30px] min-[1240px]:pl-10 @min-[900px]:grid-cols-[minmax(500px,560px)_minmax(300px,1fr)] @min-[900px]:grid-rows-[auto_1fr]">
          <header className="flex min-w-0 flex-col @min-[900px]:col-start-1">
            <input
              aria-label="Name des Rezepts"
              value={draft.name}
              maxLength={80}
              placeholder="Name des Rezepts"
              onChange={(event) => {
                change({ ...draft, name: event.target.value });
              }}
              className="field h-12 w-full border-transparent text-xl font-medium"
            />
            {draft.name.trim() === '' ? (
              <span className="text-base text-warn">Ein Rezept braucht einen Namen.</span>
            ) : (
              <span className="text-base text-dim">{FILM_NAMES[settings.filmSimulation]}</span>
            )}
          </header>
          {/* The preview keeps its place while the settings scroll past, so every change shows at once: beside them it
              stands level with the name, from the first pixel of scrolling to the last. */}
          <aside className="max-w-[720px] pt-7 @min-[900px]:col-start-2 @min-[900px]:row-span-2 @min-[900px]:row-start-1 @min-[900px]:max-w-none @min-[900px]:pt-0">
            <div className="@min-[900px]:sticky @min-[900px]:top-2">
              <Loupe settings={settings} title={`Vorschau: ${draft.name}`} />
            </div>
          </aside>
          <div className="@container flex min-w-0 flex-col gap-14 pt-9 @min-[900px]:col-start-1">
            <div className="flex flex-col gap-6">
              <SignatureEditor
                settings={settings}
                onChange={(next) => {
                  change({ ...draft, settings: next });
                }}
              />
              <textarea
                aria-label="Notizen"
                value={draft.notes}
                maxLength={4000}
                rows={2}
                placeholder="Notizen: wofür das Rezept gedacht ist, welches Licht es mag"
                onChange={(event) => {
                  change({ ...draft, notes: event.target.value });
                }}
                className="field [field-sizing:content] max-h-60 border-transparent text-dim focus:text-chalk"
              />
              <Advice advice={draft.advice} />
              <span className="text-sm text-faint">
                {draft.source.attribution ?? SOURCE_NAMES[draft.source.kind]}
              </span>
            </div>

            <Section title="Filmsimulation">
              <FilmStrip
                settings={settings}
                onChange={(film) => {
                  set({ filmSimulation: film });
                }}
              />
            </Section>

            <Section title="Tonwerte">
              <div className="flex flex-col gap-2.5">
                <ChoiceRow
                  label="D-Range-Priorität"
                  value={settings.dynamicRangePriority}
                  options={priorities}
                  onChange={(value) => {
                    set({ dynamicRangePriority: value });
                  }}
                />
                <ChoiceRow
                  label="Dynamikbereich"
                  value={priority ? 'auto' : settings.dynamicRange}
                  options={ranges}
                  disabled={priority}
                  onChange={(value) => {
                    set({ dynamicRange: value });
                  }}
                />
                <Scale
                  label="Lichter"
                  value={priority ? 0 : settings.highlight}
                  {...RANGES.tone}
                  disabled={priority}
                  disabledHint="über D-Range"
                  onChange={(value) => {
                    set({ highlight: value });
                  }}
                />
                <Scale
                  label="Schatten"
                  value={priority ? 0 : settings.shadow}
                  {...RANGES.tone}
                  disabled={priority}
                  disabledHint="über D-Range"
                  onChange={(value) => {
                    set({ shadow: value });
                  }}
                />
              </div>
            </Section>

            <Section title={mono ? 'Schwarzweiß' : 'Farbe'}>
              <div className="flex flex-col gap-2.5">
                {!mono && (
                  <>
                    <Scale
                      label="Farbe"
                      value={settings.color}
                      {...RANGES.color}
                      onChange={(value) => {
                        set({ color: value });
                      }}
                    />
                    <ChoiceRow
                      label="Color Chrome"
                      value={settings.colorChrome}
                      options={effects}
                      onChange={(value) => {
                        set({ colorChrome: value });
                      }}
                    />
                    <ChoiceRow
                      label="Color Chrome FX Blau"
                      value={settings.colorChromeBlue}
                      options={effects}
                      onChange={(value) => {
                        set({ colorChromeBlue: value });
                      }}
                    />
                  </>
                )}
                {acceptsMonochromaticColor(settings.filmSimulation) && (
                  <>
                    <Scale
                      label="Tönung warm/kalt"
                      value={settings.monochromaticColor.warmCool}
                      {...RANGES.monochromaticColor}
                      onChange={(value) => {
                        set({ monochromaticColor: { ...settings.monochromaticColor, warmCool: value } });
                      }}
                    />
                    <Scale
                      label="Tönung Magenta/Grün"
                      value={settings.monochromaticColor.magentaGreen}
                      {...RANGES.monochromaticColor}
                      onChange={(value) => {
                        set({ monochromaticColor: { ...settings.monochromaticColor, magentaGreen: value } });
                      }}
                    />
                  </>
                )}
                {settings.filmSimulation === 'sepia' && (
                  <p className="text-base text-dim">
                    Sepia bringt seine Tönung mit; Farbe und Color Chrome wirken hier nicht.
                  </p>
                )}
              </div>
            </Section>

            <Section title="Weißabgleich">
              <div className="flex flex-col gap-7">
                <div className="flex flex-col gap-2.5">
                  <div className="grid grid-cols-1 items-center gap-x-6 @min-[490px]:grid-cols-[11rem_minmax(0,1fr)]">
                    <span className="text-base text-plain">Modus</span>
                    <select
                      aria-label="Weißabgleich"
                      value={settings.whiteBalance.mode}
                      onChange={(event) => {
                        const mode = event.target.value as WhiteBalanceMode;
                        set({
                          whiteBalance: {
                            ...settings.whiteBalance,
                            mode,
                            kelvin:
                              mode === 'kelvin'
                                ? (settings.whiteBalance.kelvin ?? 5500)
                                : settings.whiteBalance.kelvin,
                          },
                        });
                      }}
                      className="field w-[260px]"
                    >
                      {WB_CHOICES.map((mode) => (
                        <option key={mode} value={mode}>
                          {WHITE_BALANCE_NAMES[mode]}
                        </option>
                      ))}
                      {settings.whiteBalance.mode.startsWith('custom') && (
                        <option value={settings.whiteBalance.mode}>
                          {WHITE_BALANCE_NAMES[settings.whiteBalance.mode]}
                        </option>
                      )}
                    </select>
                  </div>
                  {kelvinMode && (
                    <Scale
                      label="Farbtemperatur"
                      value={settings.whiteBalance.kelvin ?? 5500}
                      min={KELVIN.min}
                      max={KELVIN.max}
                      step={KELVIN_UI_STEP}
                      format={formatKelvin}
                      onChange={(value) => {
                        set({ whiteBalance: { ...settings.whiteBalance, kelvin: value } });
                      }}
                    />
                  )}
                  <p className="max-w-[60ch] pt-1 text-base text-dim">
                    Die Verschiebung färbt das ganze Bild: nach rechts wärmer, nach oben bläulicher. Rot und
                    Blau in ganzen Schritten von −9 bis +9.
                  </p>
                </div>
                <WbGrid
                  red={settings.whiteBalance.shiftRed}
                  blue={settings.whiteBalance.shiftBlue}
                  onChange={(red, blue) => {
                    set({ whiteBalance: { ...settings.whiteBalance, shiftRed: red, shiftBlue: blue } });
                  }}
                />
              </div>
            </Section>

            <Section title="Körnung">
              <div className="flex flex-col gap-2.5">
                <ChoiceRow
                  label="Stärke"
                  value={settings.grain.strength}
                  options={effects}
                  onChange={(value) => {
                    set({ grain: { ...settings.grain, strength: value } });
                  }}
                />
                <ChoiceRow
                  label="Größe"
                  value={settings.grain.size}
                  options={sizes}
                  disabled={settings.grain.strength === 'off'}
                  onChange={(value) => {
                    set({ grain: { ...settings.grain, size: value } });
                  }}
                />
              </div>
            </Section>

            <Section title="Details">
              <div className="flex flex-col gap-2.5">
                <Scale
                  label="Schärfe"
                  value={settings.sharpness}
                  {...RANGES.sharpness}
                  onChange={(value) => {
                    set({ sharpness: value });
                  }}
                />
                <Scale
                  label="Rauschunterdrückung"
                  value={settings.noiseReduction}
                  {...RANGES.noiseReduction}
                  onChange={(value) => {
                    set({ noiseReduction: value });
                  }}
                />
                <Scale
                  label="Klarheit"
                  value={settings.clarity}
                  {...RANGES.clarity}
                  onChange={(value) => {
                    set({ clarity: value });
                  }}
                />
              </div>
            </Section>

            <Section
              title="Beim Fotografieren"
              aside={<span className="text-sm text-faint">Hinweise, nicht auf der Kamera</span>}
            >
              <div className="grid grid-cols-1 gap-6 @min-[490px]:grid-cols-3">
                <Field label="ISO">
                  <input
                    className="field"
                    value={draft.advice.iso ?? ''}
                    maxLength={60}
                    placeholder="z. B. Auto bis 6400"
                    onChange={(event) => {
                      change({ ...draft, advice: { ...draft.advice, iso: event.target.value || undefined } });
                    }}
                  />
                </Field>
                <Field label="Belichtungskorrektur">
                  <input
                    className="field"
                    value={draft.advice.exposureCompensation ?? ''}
                    maxLength={60}
                    placeholder="z. B. +⅓ bis +⅔"
                    onChange={(event) => {
                      change({
                        ...draft,
                        advice: { ...draft.advice, exposureCompensation: event.target.value || undefined },
                      });
                    }}
                  />
                </Field>
                <Field label="Objektiv">
                  <input
                    className="field"
                    value={draft.advice.lens ?? ''}
                    maxLength={120}
                    placeholder="z. B. 23 mm, offen"
                    onChange={(event) => {
                      change({
                        ...draft,
                        advice: { ...draft.advice, lens: event.target.value || undefined },
                      });
                    }}
                  />
                </Field>
              </div>
            </Section>
          </div>
        </div>
      </div>

      <Sheet
        open={confirmDelete}
        title="Rezept löschen?"
        width={500}
        onClose={() => {
          setConfirmDelete(false);
        }}
        footer={
          <>
            <Button
              tone="quiet"
              onClick={() => {
                setConfirmDelete(false);
              }}
            >
              Behalten
            </Button>
            <Button tone="danger" onClick={() => void remove()}>
              Löschen
            </Button>
          </>
        }
      >
        <p className="text-base text-dim">
          „{draft.name}“ wird aus „{nameOf('library')}“ entfernt. Slots auf der Kamera bleiben, wie sie sind.
        </p>
      </Sheet>
    </div>
  );
}

/** How to shoot the recipe, at a glance beside its photo; edited further down under "Beim Fotografieren". */
function Advice({ advice }: { advice: Recipe['advice'] }) {
  const rows = [
    ['ISO', advice.iso],
    ['Belichtung', advice.exposureCompensation],
    ['Objektiv', advice.lens],
  ].filter((row): row is [string, string] => typeof row[1] === 'string' && row[1].trim() !== '');
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-1.5 text-base">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-faint">{label}</dt>
          <dd className="text-dim">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
