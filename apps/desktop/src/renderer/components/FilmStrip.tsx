import { memo, useEffect, useRef } from 'react';
import { FILM_SIMULATIONS, isMonochrome, type FilmSimulation, type RecipeSettings } from '@frs/domain';
import { useStrings } from '../lib/language';
import { FilmFrame } from './FilmFrame';
import { Mark } from './ui';

const COLOUR = FILM_SIMULATIONS.filter((film) => !isMonochrome(film));
const MONO = FILM_SIMULATIONS.filter((film) => isMonochrome(film));

/**
 * Every film simulation as a small photo of the same scene, with the rest of the recipe applied: the choice is
 * made by looking, not by reading names.
 */
export function FilmStrip({
  settings,
  onChange,
}: {
  settings: RecipeSettings;
  onChange: (film: FilmSimulation) => void;
}) {
  const t = useStrings();
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = strip.current;
    const active = box?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!box || !active) return;
    // Only the strip moves, never the page around it, and only for a film that is not in full view.
    const [here, all] = [active.getBoundingClientRect(), box.getBoundingClientRect()];
    if (here.left < all.left || here.right > all.right)
      box.scrollLeft += here.left + here.width / 2 - (all.left + all.width / 2);
  }, [settings.filmSimulation]);
  const choice = (film: FilmSimulation) => (
    <FilmChoice
      key={film}
      film={film}
      settings={settings}
      active={settings.filmSimulation === film}
      onChange={onChange}
    />
  );
  return (
    <div
      ref={strip}
      role="radiogroup"
      aria-label={t.recipe.film}
      className="strip flex gap-4 py-1"
      onKeyDown={(event) => {
        const all = FILM_SIMULATIONS;
        const index = all.indexOf(settings.filmSimulation);
        const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        const next = all[index + delta];
        if (delta !== 0 && next) {
          event.preventDefault();
          onChange(next);
        }
      }}
    >
      {COLOUR.map(choice)}
      {/* A wider gap sets the black-and-white films apart. */}
      <span className="w-4 shrink-0" aria-hidden />
      {MONO.map(choice)}
    </div>
  );
}

const FilmChoice = memo(function FilmChoice({
  film,
  settings,
  active,
  onChange,
}: {
  film: FilmSimulation;
  settings: RecipeSettings;
  active: boolean;
  onChange: (film: FilmSimulation) => void;
}) {
  const name = useStrings().values.films[film];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      onClick={() => {
        onChange(film);
      }}
      className="group flex w-[132px] shrink-0 flex-col gap-2.5 text-left"
    >
      <FilmFrame
        settings={{ ...settings, filmSimulation: film }}
        grain={false}
        title={name}
        className={`block aspect-[3/2] w-full transition-opacity ${active ? '' : 'opacity-60 group-hover:opacity-100'}`}
      />
      <span
        className={`relative pl-[11px] text-sm whitespace-nowrap transition-colors ${active ? 'text-chalk' : 'text-faint group-hover:text-plain'}`}
      >
        <Mark on={active} className="left-0 h-3.5" />
        {name}
      </span>
    </button>
  );
});
