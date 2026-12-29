import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { clampIndex } from '../../core/dial';
import { PHOTO_IDS } from '../../core/stores';
import { LookPhoto } from '../../look/LookPhoto';
import { showLooks, useLooks } from '../../look/looks';
import { getReady, lightBehindNames, usePhoto } from '../../look/photos';
import { addStarters, begin, prefer, slotOf, useApp, useStrings } from '../../state/library';
import { Dial, type DialName } from '../../ui/Dial';
import { GlassButton } from '../../ui/Glass';
import { FurezMark } from '../../ui/Icon';
import { recipePhotoSize } from '../../ui/layout';
import { Button } from '../../ui/Press';
import { COLOR, FADE_MS, MARGIN, ON_PHOTO } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

const LIGHT_MS = 420;
/** The other pages get their photos once this one has come to rest. */
const GET_READY_MS = 1200;

const importRecipe = (): void => {
  router.push('/add');
};
const newRecipe = (): void => {
  router.push(`/recipe/${begin().id}?edit=1`);
};

/** The recipes, on the film dial of the camera: the photo shows what the name at the mark does. */
export default function Recipes() {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const size = useMemo(() => ({ width: window.width, height: window.height }), [window.width, window.height]);
  const recipes = useApp((state) => state.recipes);
  const { lastRecipe, onCamera } = useApp((state) => state.preferences);
  const notice = useApp((state) => state.notice !== undefined);

  const settings = useMemo(() => recipes.map((recipe) => recipe.settings), [recipes]);
  const wanted = clampIndex(
    recipes.findIndex((recipe) => recipe.id === lastRecipe),
    recipes.length,
  );
  const looks = useLooks(settings, wanted);
  // The dial reports where it came to rest. Only a change from elsewhere moves it: a new recipe, or one that is gone.
  const shown = useRef({ settings, last: lastRecipe });
  useEffect(() => {
    if (shown.current.settings === settings && shown.current.last === lastRecipe) return;
    shown.current = { settings, last: lastRecipe };
    showLooks(looks, settings, wanted);
  }, [settings, lastRecipe, wanted, looks]);

  const photo = usePhoto();
  const light = useSharedValue(lightBehindNames(photo));
  useEffect(() => {
    light.value = withTiming(lightBehindNames(photo), { duration: LIGHT_MS });
  }, [photo, light]);

  useEffect(() => {
    const later = setTimeout(() => void getReady(PHOTO_IDS, [recipePhotoSize(size), size]), GET_READY_MS);
    return () => {
      clearTimeout(later);
    };
  }, [size]);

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
  const come = useCallback(
    (index: number) => {
      const last = recipes[index]?.id ?? null;
      shown.current = { settings, last };
      void prefer({ lastRecipe: last });
    },
    [recipes, settings],
  );
  const open = useCallback(
    (index: number) => {
      const recipe = recipes[index];
      if (recipe) router.push(`/recipe/${recipe.id}`);
    },
    [recipes],
  );
  const edit = (): void => {
    const recipe = recipes[wanted];
    if (recipe) router.push(`/recipe/${recipe.id}?edit=1`);
  };

  return (
    <View style={styles.page}>
      <LookPhoto looks={looks} size={size} light={light} style={StyleSheet.absoluteFill} />
      {recipes.length > 0 ? (
        <Animated.View key="dial" entering={FadeIn.duration(FADE_MS)} style={StyleSheet.absoluteFill}>
          <Dial
            names={names}
            position={looks.position}
            at={wanted}
            height={size.height}
            label={t.home.dial}
            hint={t.home.dialHint}
            onRest={come}
            onOpen={open}
          />
          {/* A message stands in the same place. */}
          {!notice && (
            <Animated.View
              entering={FadeIn.duration(FADE_MS)}
              style={[styles.foot, { bottom: insets.bottom + 16 }]}
              pointerEvents="box-none"
            >
              <GlassButton words={t.home.edit} label={t.home.edit} onPress={edit} />
            </Animated.View>
          )}
        </Animated.View>
      ) : (
        <Animated.View key="empty" entering={FadeIn.duration(FADE_MS)} style={StyleSheet.absoluteFill}>
          <ScrollView
            contentContainerStyle={[
              styles.empty,
              { paddingTop: insets.top + 64, paddingBottom: insets.bottom + 24 },
            ]}
            alwaysBounceVertical={false}
          >
            <Txt kind="title" style={ON_PHOTO}>
              {t.home.emptyTitle}
            </Txt>
            <Txt color={COLOR.chalk} style={[ON_PHOTO, styles.emptyText]}>
              {t.home.emptyText}
            </Txt>
            <Button label={t.home.examples} onPress={() => void addStarters()} onPhoto />
          </ScrollView>
        </Animated.View>
      )}
      <View style={[styles.head, { top: insets.top + 4 }]} pointerEvents="box-none">
        <FurezMark height={26} />
        <View style={styles.space} />
        <GlassButton words={t.home.import} label={t.add.title} onPress={importRecipe} />
        <GlassButton icon="plus" words={t.home.new} label={t.recipe.untitled} onPress={newRecipe} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  space: { flex: 1 },
  head: {
    position: 'absolute',
    left: MARGIN - 3,
    right: 16,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  foot: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  empty: { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: MARGIN },
  emptyText: { marginTop: 8, marginBottom: 28 },
});
