import { WHITE_BALANCE_MODES, type Recipe, type RecipeSettings } from '@frs/domain';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FIRST_KELVIN } from '../core/describe';
import { keep, recipeOf, useRecipe, useStrings } from '../state/library';
import type { DialName } from '../ui/Dial';
import { DialPage } from '../ui/DialPage';

export default function WhiteBalancePage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useRecipe(id);
  return recipe ? <Lights recipe={recipe} /> : <Redirect href="/" />;
}

/** The light a recipe is balanced for. How far it is shifted from there stands on the recipe's page. */
function Lights({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  const [base] = useState(recipe.settings);
  const settings = useMemo(
    () =>
      WHITE_BALANCE_MODES.map((mode): RecipeSettings => {
        const { whiteBalance } = base;
        const kelvin = mode === 'kelvin' ? { kelvin: whiteBalance.kelvin ?? FIRST_KELVIN } : {};
        return { ...base, whiteBalance: { ...whiteBalance, mode, ...kelvin } };
      }),
    [base],
  );
  const names = useMemo(
    () => WHITE_BALANCE_MODES.map((mode): DialName => ({ key: mode, name: t.values.whiteBalance[mode] })),
    [t],
  );
  return (
    <DialPage
      title={t.values.settings['whiteBalance.mode']}
      names={names}
      settings={settings}
      start={WHITE_BALANCE_MODES.indexOf(base.whiteBalance.mode)}
      onRest={(index) => {
        const chosen = settings[index];
        const now = recipeOf(recipe.id);
        if (chosen && now)
          void keep({ ...now, settings: { ...now.settings, whiteBalance: chosen.whiteBalance } });
      }}
    />
  );
}
