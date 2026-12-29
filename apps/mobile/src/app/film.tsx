import { FILM_SIMULATIONS, normalizeSettings, type Recipe } from '@frs/domain';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { keep, recipeOf, useRecipe, useStrings } from '../state/library';
import type { DialName } from '../ui/Dial';
import { DialPage } from '../ui/DialPage';

export default function FilmPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useRecipe(id);
  return recipe ? <Films recipe={recipe} /> : <Redirect href="/" />;
}

/** The film of a recipe. */
function Films({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  // A black-and-white film drops the colour values. Turning past one must not lose them, so every film starts here.
  const [base] = useState(recipe.settings);
  const settings = useMemo(
    () => FILM_SIMULATIONS.map((filmSimulation) => normalizeSettings({ ...base, filmSimulation })),
    [base],
  );
  const names = useMemo(
    () => FILM_SIMULATIONS.map((film): DialName => ({ key: film, name: t.values.films[film] })),
    [t],
  );
  return (
    <DialPage
      title={t.values.settings.filmSimulation}
      names={names}
      settings={settings}
      start={FILM_SIMULATIONS.indexOf(base.filmSimulation)}
      onRest={(index) => {
        const chosen = settings[index];
        const now = recipeOf(recipe.id);
        if (chosen && now) void keep({ ...now, settings: chosen });
      }}
    />
  );
}
