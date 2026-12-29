import { router } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { clampIndex } from '../../core/dial';
import { LookPhoto } from '../../look/LookPhoto';
import { prefer, slotOf, useApp, useStrings } from '../../state/library';
import { Dial, type DialName } from '../../ui/Dial';
import { FurezMark } from '../../ui/Icon';
import { Button, IconButton } from '../../ui/Press';
import { COLOR, MARGIN, ON_PHOTO } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

/** How much of the photo's light is left behind the names. */
const LIGHT = 0.66;

/** The recipes, on the film dial of the camera: the photo shows what the name at the mark does. */
export default function Recipes() {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const recipes = useApp((state) => state.recipes);
  const { lastRecipe, onCamera } = useApp((state) => state.preferences);
  const at = recipes.findIndex((recipe) => recipe.id === lastRecipe);
  const position = useSharedValue(Math.max(0, at));

  // A recipe was added, removed or brought back: the dial stands on the one that matters now.
  useEffect(() => {
    const here = Math.round(position.value);
    const wanted = at >= 0 ? at : clampIndex(here, recipes.length);
    if (here !== wanted) position.value = wanted;
  }, [at, recipes.length, position]);

  const looks = useMemo(() => recipes.map((recipe) => recipe.settings), [recipes]);
  const names = useMemo(
    () =>
      recipes.map((recipe): DialName => ({
        key: recipe.id,
        name: recipe.name,
        prefix: slotOf(recipe, onCamera),
        detail: t.values.films[recipe.settings.filmSimulation],
      })),
    [recipes, onCamera, t],
  );

  return (
    <View style={styles.page}>
      <LookPhoto looks={looks} position={position} light={LIGHT} style={StyleSheet.absoluteFill} />
      {recipes.length > 0 ? (
        <Dial
          names={names}
          position={position}
          label={t.home.dial}
          hint={t.home.dialHint}
          style={StyleSheet.absoluteFill}
          onRest={(index) => {
            const recipe = recipes[index];
            if (recipe) void prefer({ lastRecipe: recipe.id });
          }}
          onOpen={(index) => {
            const recipe = recipes[index];
            if (recipe) router.push(`/recipe/${recipe.id}`);
          }}
        />
      ) : (
        <View style={styles.empty}>
          <Txt kind="title" style={ON_PHOTO}>
            {t.home.emptyTitle}
          </Txt>
          <Txt color={COLOR.chalk} style={[ON_PHOTO, styles.emptyText]}>
            {t.home.emptyText}
          </Txt>
          <Button
            label={t.home.add}
            onPress={() => {
              router.push('/add');
            }}
          />
        </View>
      )}
      <View style={[styles.head, { top: insets.top }]} pointerEvents="box-none">
        <FurezMark height={26} />
        <IconButton
          icon="plus"
          label={t.home.add}
          onPress={() => {
            router.push('/add');
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: {
    position: 'absolute',
    left: MARGIN - 3,
    right: MARGIN - 14,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  empty: { flex: 1, justifyContent: 'center', paddingHorizontal: MARGIN },
  emptyText: { marginTop: 8, marginBottom: 28 },
});
