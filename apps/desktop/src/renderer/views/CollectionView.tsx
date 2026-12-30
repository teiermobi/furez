import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { collectionAdvice, takenFromCollection, type CollectionEntry, type Recipe } from '@frs/domain';
import { Choice } from '../components/Choice';
import { FilmFrame } from '../components/FilmFrame';
import { Icon } from '../components/icons';
import { Button, Crossfade, Heading, Mark } from '../components/ui';
import { attempt, messageOf } from '../lib/api';
import { useLanguage, useStrings } from '../lib/language';
import { SCENES, type SceneId } from '../lib/photo';
import { placeOf } from '../lib/places';
import { KEYS, useCollection, useRecipes } from '../lib/queries';
import { useUi } from '../lib/store';

/** Whoever leaves the collection has seen what is new in it. React mounts twice while developing: only the end counts. */
let leaving: ReturnType<typeof setTimeout> | undefined;

function useSeen(fresh: readonly string[] | undefined): void {
  const client = useQueryClient();
  useEffect(() => {
    clearTimeout(leaving);
    if (!fresh?.length) return;
    return () => {
      leaving = setTimeout(() => {
        void attempt('collection.see', { ids: [...fresh] }).then(() =>
          client.invalidateQueries({ queryKey: KEYS.collection }),
        );
      }, 0);
    };
  }, [fresh, client]);
}

/** The recipes of FUREZ, to take from: a list, and the chosen one large. */
export function CollectionView() {
  const t = useStrings();
  const language = useLanguage();
  const place = placeOf('collection', t);
  const { sections, fresh } = useCollection().data ?? {};
  const own = useRecipes().data;
  const taken = takenFromCollection(own ?? []);
  const [chosen, choose] = useState<string>();
  useSeen(fresh);
  const all = sections?.flatMap(({ recipes }) => recipes) ?? [];
  const shown = all.find(({ id }) => id === chosen) ?? all[0];
  return (
    <div className="flex h-full">
      <aside className="flex w-[clamp(304px,27vw,340px)] shrink-0 flex-col">
        <header className="drag shrink-0 pt-9 pr-4 pb-5 pl-10">
          <Heading title={place.name} line={place.line} />
        </header>
        <div className="scroll-area flex flex-1 flex-col gap-6 pb-6" aria-label={t.collection.list}>
          {sections?.map(({ id, name, recipes }) => (
            <section key={id} aria-label={name?.[language]}>
              {name && <h2 className="pb-1.5 pl-10 text-sm text-faint">{name[language]}</h2>}
              <ul>
                {recipes.map((recipe) => (
                  <li key={recipe.id}>
                    <Row
                      recipe={recipe}
                      active={recipe.id === shown?.id}
                      fresh={fresh?.includes(recipe.id) === true}
                      taken={taken.has(recipe.id)}
                      onSelect={() => {
                        choose(recipe.id);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </aside>
      <section className="min-w-0 flex-1">
        {shown && <Large key={shown.id} recipe={shown} own={taken.get(shown.id)} />}
      </section>
    </div>
  );
}

function Row({
  recipe: { name, purpose },
  active,
  fresh,
  taken,
  onSelect,
}: {
  recipe: CollectionEntry;
  active: boolean;
  fresh: boolean;
  taken: boolean;
  onSelect: () => void;
}) {
  const t = useStrings();
  const language = useLanguage();
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      className="group relative flex w-full flex-col py-2.5 pr-6 pl-[53px] text-left -outline-offset-2"
    >
      <span className="relative flex min-w-0 items-center gap-2.5">
        <Mark on={active} className="-left-[13px] h-[18px]" />
        <span
          className={`min-w-0 truncate text-md font-medium transition-colors ${active ? 'text-chalk' : 'text-plain group-hover:text-chalk'}`}
        >
          {name[language]}
        </span>
        {taken ? (
          <>
            <Icon name="check" size={16} className="text-dim" />
            <span className="sr-only">{t.collection.taken}</span>
          </>
        ) : (
          fresh && <span className="text-sm text-accent">{t.collection.fresh}</span>
        )}
      </span>
      <span className="truncate text-sm text-faint">{purpose[language]}</span>
    </button>
  );
}

/** One of them, large: what it does to a photo, what it is for, and the way into the own recipes. */
function Large({ recipe, own }: { recipe: CollectionEntry; own: Recipe | undefined }) {
  const t = useStrings();
  const language = useLanguage();
  const client = useQueryClient();
  const { go, select, toast } = useUi.getState();
  const [scene, setScene] = useState<SceneId>(recipe.scenes[0] ?? 'landscape');
  const [taking, setTaking] = useState(false);
  const { settings, purpose } = recipe;
  const name = recipe.name[language];
  const { iso, exposureCompensation } = collectionAdvice(recipe, language);

  const take = async (): Promise<void> => {
    setTaking(true);
    const reply = await attempt('collection.take', { id: recipe.id });
    if (!reply.ok) toast(messageOf(reply.error), 'bad');
    await client.invalidateQueries({ queryKey: KEYS.recipes });
    setTaking(false);
  };
  return (
    <div className="flex h-full flex-col">
      <div className="drag flex shrink-0 items-center justify-end gap-5 px-8 pt-9 pb-4 min-[1240px]:px-10">
        <Crossfade id={own ? 'open' : 'take'} className="justify-items-end">
          {own ? (
            <div className="flex items-center gap-5">
              <span className="flex items-center gap-2 text-base text-plain">
                <Icon name="check" size={18} className="text-accent" />
                {t.collection.taken}
              </span>
              <Button
                onClick={() => {
                  select(own.id);
                  go('library');
                }}
              >
                {t.collection.open}
              </Button>
            </div>
          ) : (
            <Button tone="primary" disabled={taking} onClick={() => void take()}>
              {t.collection.take}
            </Button>
          )}
        </Crossfade>
      </div>
      <div className="scroll-area min-h-0 flex-1">
        <div className="flex max-w-[960px] flex-col pt-2 pr-[22px] pb-16 pl-8 min-[1240px]:pr-[30px] min-[1240px]:pl-10">
          <h2 className="truncate text-xl font-medium text-chalk">{name}</h2>
          <p className="text-base text-dim">{purpose[language]}</p>
          <FilmFrame
            settings={settings}
            scene={scene}
            title={t.recipe.preview(name)}
            className="mt-6 aspect-[3/2] w-full"
          />
          <Choice
            label={t.photo.sample}
            value={scene}
            options={SCENES.map(({ id }) => ({ value: id, label: t.photo[id] }))}
            onChange={setScene}
            className="mt-3 justify-end"
          />
          <dl className="mt-6 grid max-w-[420px] grid-cols-2 gap-x-8 gap-y-1.5 text-base">
            <dt className="sr-only">{t.recipe.film}</dt>
            <dd className="text-chalk">{t.values.films[settings.filmSimulation]}</dd>
            <dd className="text-chalk">{t.values.dynamicRange[settings.dynamicRange]}</dd>
            <dd className="text-dim">{iso && `${t.recipe.iso} ${iso}`}</dd>
            <dd className="text-dim">
              {exposureCompensation && `${t.recipe.exposure} ${exposureCompensation}`}
            </dd>
          </dl>
        </div>
      </div>
    </div>
  );
}
