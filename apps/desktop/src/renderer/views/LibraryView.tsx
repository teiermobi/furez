import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FILM_NAMES, type Recipe } from '@frs/domain';
import type { ImportPreview } from '@frs/application';
import { DropHere } from '../components/DropHere';
import { Icon } from '../components/icons';
import { Empty, Heading, IconButton, Mark } from '../components/ui';
import { attempt, pathsOf } from '../lib/api';
import type { SlotTarget } from '../../shared/api';
import { KEYS, useCamera, useRecipes } from '../lib/queries';
import { CUSTOM_SLOTS, FS_SLOTS, useSlotContents } from '../lib/slots';
import { placeOf } from '../lib/places';
import { useUi } from '../lib/store';
import { ImportSheet } from './ImportSheet';
import { RecipeEditor } from './RecipeEditor';

const PLACE = placeOf('library');

function matches(recipe: Recipe, query: string): boolean {
  if (query === '') return true;
  const haystack = [recipe.name, FILM_NAMES[recipe.settings.filmSimulation], recipe.notes, ...recipe.tags]
    .join(' ')
    .toLocaleLowerCase('de');
  return query
    .toLocaleLowerCase('de')
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

export function LibraryView() {
  const client = useQueryClient();
  const recipes = useRecipes();
  const selectedId = useUi((state) => state.selectedRecipeId);
  const select = useUi((state) => state.select);
  const toast = useUi((state) => state.toast);
  const [query, setQuery] = useState('');
  const [previews, setPreviews] = useState<ImportPreview[]>();
  const [dropping, setDropping] = useState(false);

  const all = useMemo(() => recipes.data ?? [], [recipes.data]);
  const camera = useCamera();
  const connected = camera.data?.usbModeOk === true;
  const { contents } = useSlotContents(camera.data ?? undefined);
  // Where each recipe really sits on the connected camera, read from the camera, in the order of its dials.
  const placed = useMemo(() => {
    const map = new Map<string, SlotTarget[]>();
    if (!connected) return map;
    for (const slot of [...FS_SLOTS, ...CUSTOM_SLOTS]) {
      const id = contents.get(slot)?.match?.id;
      if (id) map.set(id, [...(map.get(id) ?? []), slot]);
    }
    return map;
  }, [contents, connected]);
  const shown = useMemo(() => all.filter((recipe) => matches(recipe, query.trim())), [all, query]);
  const selected = all.find((recipe) => recipe.id === selectedId) ?? all[0];

  useEffect(() => {
    if (!selectedId && all[0]) select(all[0].id);
  }, [selectedId, all, select]);

  const importPaths = useCallback(
    async (paths: string[]): Promise<void> => {
      if (paths.length === 0) return;
      const reply = await attempt('library.importFiles', { paths });
      if (reply.ok) setPreviews(reply.value);
      else toast(reply.error.message, 'bad');
    },
    [toast],
  );

  // Pasting a recipe text anywhere outside a text field imports it.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      if (isTyping(event.target)) return;
      const text = event.clipboardData?.getData('text/plain').trim();
      if (!text) return;
      event.preventDefault();
      void attempt('library.importText', { text }).then((reply) => {
        if (reply.ok) setPreviews([reply.value]);
        else toast(reply.error.message, 'bad');
      });
    };
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
    };
  }, [toast]);

  const create = async (): Promise<void> => {
    const reply = await attempt('library.create', { name: 'Neues Rezept' });
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    client.setQueryData<Recipe[]>(KEYS.recipes, (list) => [reply.value, ...(list ?? [])]);
    select(reply.value.id);
    setQuery('');
  };
  const chooseFiles = async (): Promise<void> => {
    const reply = await attempt('photos.choose', { kind: 'recipes' });
    if (reply.ok) await importPaths(reply.value);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDropping(false);
    void importPaths(pathsOf(event.dataTransfer.files));
  };

  return (
    <div
      className="relative flex h-full"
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
      <aside className="flex w-[clamp(304px,27vw,340px)] shrink-0 flex-col">
        <header className="drag shrink-0 pt-9 pr-4 pb-5 pl-10">
          <Heading title={PLACE.name} line={PLACE.line} />
        </header>
        <div className="flex items-center pr-3 pb-4 pl-10">
          <label className="relative min-w-0 flex-1">
            <Icon
              name="search"
              size={18}
              className="pointer-events-none absolute top-1/2 left-0 -translate-y-1/2 text-faint"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="Suchen"
              aria-label="Rezepte durchsuchen"
              className="field w-full pl-7"
            />
          </label>
          <IconButton label="Rezepte importieren" className="ml-1" onClick={() => void chooseFiles()}>
            <Icon name="import" />
          </IconButton>
          <IconButton label="Neues Rezept" className="-ml-1" onClick={() => void create()}>
            <Icon name="plus" />
          </IconButton>
        </div>
        <ul className="scroll-area flex-1 pb-6" aria-label="Rezepte">
          {shown.map((recipe) => (
            <li key={recipe.id}>
              <RecipeRow
                recipe={recipe}
                slots={placed.get(recipe.id) ?? []}
                active={recipe.id === selected?.id}
                onSelect={() => {
                  select(recipe.id);
                }}
              />
            </li>
          ))}
          {recipes.isSuccess && shown.length === 0 && all.length > 0 && (
            <li className="px-10 py-4 text-base text-dim">Kein Rezept passt zu „{query}“.</li>
          )}
        </ul>
      </aside>

      <section className="min-w-0 flex-1">
        {selected ? (
          <RecipeEditor key={selected.id} recipe={selected} />
        ) : (
          recipes.isSuccess && (
            <Empty title="Noch keine Rezepte">
              Lege ein neues Rezept an, ziehe Rezeptdateien oder Fotos hierher, oder füge einen Rezepttext mit
              ⌘V ein.
            </Empty>
          )
        )}
      </section>

      <DropHere show={dropping}>Loslassen zum Importieren</DropHere>

      <ImportSheet
        previews={previews}
        onClose={() => {
          setPreviews(undefined);
        }}
      />
    </div>
  );
}

function RecipeRow({
  recipe,
  slots,
  active,
  onSelect,
}: {
  recipe: Recipe;
  /** The camera slots that hold this recipe right now. */
  slots: readonly SlotTarget[];
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      className="group relative flex w-full flex-col py-2.5 pr-6 pl-[53px] text-left -outline-offset-2"
    >
      <span className="relative flex min-w-0 items-center gap-2">
        <Mark on={active} className="-left-[13px] h-[18px]" />
        <span
          className={`min-w-0 truncate text-md font-medium transition-colors ${active ? 'text-chalk' : 'text-plain group-hover:text-chalk'}`}
        >
          {recipe.name || 'Ohne Namen'}
        </span>
        {recipe.favorite && (
          <>
            <Icon name="star" size={13} fill className="text-accent" />
            <span className="sr-only">Favorit</span>
          </>
        )}
      </span>
      <span className="flex min-w-0 items-baseline gap-4 text-sm text-faint">
        <span className="truncate">{FILM_NAMES[recipe.settings.filmSimulation]}</span>
        {slots.length > 0 && (
          <span
            className={`ml-auto shrink-0 transition-colors ${active ? 'text-accent' : 'text-dim'}`}
            title={`Auf der Kamera: ${slots.join(', ')}`}
          >
            {slots.join(' ')}
          </span>
        )}
      </span>
    </button>
  );
}
