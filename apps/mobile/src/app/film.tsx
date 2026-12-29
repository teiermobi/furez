import { FILM_SIMULATIONS, normalizeSettings, type Recipe } from '@frs/domain';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LookPhoto } from '../look/LookPhoto';
import { keep, recipeOf, useApp, useStrings } from '../state/library';
import { Dial, type DialName } from '../ui/Dial';
import { IconButton } from '../ui/Press';
import { goBack } from '../ui/Screen';
import { COLOR, MARGIN } from '../ui/theme';

const LIGHT = 0.76;

/** The film of a recipe, chosen like at the camera: the dial over the picture, with everything else as it is. */
export default function FilmPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useApp((state) => state.recipes.find((entry) => entry.id === id));
  return recipe ? <Films recipe={recipe} /> : <Redirect href="/" />;
}

function Films({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  // A black-and-white film drops the colour values. Turning past one must not lose them, so every film starts here.
  const [base] = useState(recipe.settings);
  const looks = useMemo(
    () => FILM_SIMULATIONS.map((filmSimulation) => normalizeSettings({ ...base, filmSimulation })),
    [base],
  );
  const names = useMemo(
    () => FILM_SIMULATIONS.map((film): DialName => ({ key: film, name: t.values.films[film] })),
    [t],
  );
  const position = useSharedValue(FILM_SIMULATIONS.indexOf(base.filmSimulation));
  return (
    <View style={styles.page}>
      <LookPhoto looks={looks} position={position} light={LIGHT} style={StyleSheet.absoluteFill} />
      <Dial
        names={names}
        position={position}
        label={t.values.settings.filmSimulation}
        style={StyleSheet.absoluteFill}
        onRest={(index) => {
          const settings = looks[index];
          const now = recipeOf(recipe.id);
          if (settings && now) void keep({ ...now, settings });
        }}
        onOpen={goBack}
      />
      <View style={[styles.head, { top: insets.top }]} pointerEvents="box-none">
        <IconButton icon="back" label={t.common.back} onPress={goBack} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: { position: 'absolute', left: MARGIN - 14, right: MARGIN - 14, height: 52, justifyContent: 'center' },
});
