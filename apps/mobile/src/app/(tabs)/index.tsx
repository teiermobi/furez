import { router, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { clampIndex } from '../../core/dial';
import { placeOf } from '../../core/slots';
import { PHOTO_IDS } from '../../core/stores';
import { LookPhoto } from '../../look/LookPhoto';
import { showLooks, useLooks } from '../../look/looks';
import { getReady } from '../../look/photos';
import { useSceneStep, useSceneSwipe, useStage } from '../../look/stage';
import { THUMB } from '../../look/thumbs';
import { addStarters, begin, prefer, useApp, useStrings } from '../../state/library';
import { Dial, type DialName } from '../../ui/Dial';
import { GlassButton } from '../../ui/Glass';
import { GLASS_EDGE, useEdges } from '../../ui/Head';
import { FurezMark } from '../../ui/Icon';
import { recipePhotoSize } from '../../ui/layout';
import { Button } from '../../ui/Press';
import { SceneSign } from '../../ui/SceneSign';
import { COLOR, FADE_MS, MARGIN, ON_PHOTO, TARGET } from '../../ui/theme';
import { Txt } from '../../ui/Txt';
import { useHint } from '../../ui/useHint';

/** The other pages get their photos once this one has come to rest. */
const GET_READY_MS = 1200;

const importRecipe = (): void => {
  router.push('/add');
};
const newRecipe = (): void => {
  router.push(`/recipe/${begin().id}`);
};
const showAll = (): void => {
  router.push('/recipes');
};

/** The recipes, on the film dial of the camera: the photo shows what the name at the mark does. */
export default function Recipes() {
  const t = useStrings();
  const { head, foot } = useEdges();
  const window = useWindowDimensions();
  const size = useMemo(() => ({ width: window.width, height: window.height }), [window.width, window.height]);
  const recipes = useApp((state) => state.recipes);
  const { lastRecipe, onCamera, sent } = useApp((state) => state.preferences);
  const notice = useApp((state) => state.notice !== undefined);

  const settings = useMemo(() => recipes.map((recipe) => recipe.settings), [recipes]);
  const wanted = clampIndex(
    recipes.findIndex((recipe) => recipe.id === lastRecipe),
    recipes.length,
  );
  const looks = useLooks(settings, wanted);
  // The dial says where it goes. Only a change from elsewhere moves it: a new recipe, or one that is gone.
  const shown = useRef({ settings, last: lastRecipe });
  useEffect(() => {
    if (shown.current.settings === settings && shown.current.last === lastRecipe) return;
    shown.current = { settings, last: lastRecipe };
    showLooks(looks, settings, wanted);
  }, [settings, lastRecipe, wanted, looks]);

  const stage = useStage();
  const step = useSceneStep(stage);
  const focused = useIsFocused();
  const hint = useHint('swipe', focused && recipes.length > 0);
  const swipe = useSceneSwipe(stage, size.width, hint.done);

  useEffect(() => {
    const later = setTimeout(
      () => void getReady(PHOTO_IDS, [recipePhotoSize(size), size, THUMB]),
      GET_READY_MS,
    );
    return () => {
      clearTimeout(later);
    };
  }, [size]);

  const names = useMemo(
    () =>
      recipes.map((recipe): DialName => {
        const place = placeOf(recipe, { onCamera, sent });
        const film = t.values.films[recipe.settings.filmSimulation];
        return {
          key: recipe.id,
          name: recipe.name,
          prefix: place?.slot,
          faded: place?.changed,
          film,
          detail: place?.changed ? `${film}, ${t.home.changedSince}` : film,
        };
      }),
    [recipes, onCamera, sent, t],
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
  const actions = [
    {
      name: 'scene',
      label: t.home.nextScene,
      run: () => {
        step(1);
      },
    },
  ];

  return (
    <View style={styles.page}>
      <LookPhoto looks={looks} size={size} stage={stage} behindNames style={StyleSheet.absoluteFill} />
      {recipes.length > 0 ? (
        <Animated.View key="dial" entering={FadeIn.duration(FADE_MS)} style={StyleSheet.absoluteFill}>
          {/* Up and down turns the dial, sideways changes the photo behind it. */}
          <Dial
            names={names}
            position={looks.position}
            at={wanted}
            height={size.height}
            beside={swipe}
            label={t.home.dial}
            hint={t.home.dialHint}
            actions={actions}
            onCome={come}
            onOpen={open}
          />
          <View style={[styles.sign, { top: head + TARGET + 14 }]} pointerEvents="none">
            <SceneSign stage={stage} hint={hint.shown ? t.recipe.swipe : undefined} />
          </View>
          {/* A message stands in the same place. */}
          {!notice && (
            <Animated.View
              entering={FadeIn.duration(FADE_MS)}
              style={[styles.foot, { bottom: foot }]}
              pointerEvents="box-none"
            >
              {recipes.length > 1 && <GlassButton words={t.home.all} label={t.home.all} onPress={showAll} />}
              <GlassButton
                words={t.home.edit}
                label={t.home.edit}
                onPress={() => {
                  open(wanted);
                }}
              />
            </Animated.View>
          )}
        </Animated.View>
      ) : (
        <Animated.View key="empty" entering={FadeIn.duration(FADE_MS)} style={StyleSheet.absoluteFill}>
          <ScrollView
            contentContainerStyle={[styles.empty, { paddingTop: head + 64, paddingBottom: foot }]}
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
      <View style={[styles.head, { top: head }]} pointerEvents="box-none">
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
    right: GLASS_EDGE,
    height: TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sign: { position: 'absolute', left: MARGIN, right: MARGIN },
  foot: {
    position: 'absolute',
    left: GLASS_EDGE,
    right: GLASS_EDGE,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 14,
  },
  empty: { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: MARGIN },
  emptyText: { marginTop: 8, marginBottom: 28 },
});
