import { router, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { clampIndex } from '../../core/dial';
import { placeOf } from '../../core/slots';
import { PHOTO_IDS, type ViewId } from '../../core/stores';
import { LookPhoto } from '../../look/LookPhoto';
import { showLooks, useLooks } from '../../look/looks';
import { getReady } from '../../look/photos';
import { useSceneStep, useSceneTurn, useStage } from '../../look/stage';
import { THUMB } from '../../look/thumbs';
import { useCollection } from '../../state/collection';
import { useNews } from '../../state/news';
import { addStarters, begin, prefer, useApp, useStrings } from '../../state/library';
import { CameraLine, CAMERA_ROOM } from '../../ui/CameraLine';
import { Dial, lettersOf, type DialName } from '../../ui/Dial';
import { GlassButton } from '../../ui/Glass';
import { GLASS_EDGE, useEdges } from '../../ui/Head';
import { FurezMark } from '../../ui/Icon';
import { nameEnd, recipePhotoSize } from '../../ui/layout';
import { NewsLine, NEWS_ROOM } from '../../ui/NewsLine';
import { Button } from '../../ui/Press';
import { RecipeList } from '../../ui/RecipeList';
import { SceneSign } from '../../ui/SceneSign';
import { Sky } from '../../ui/Sky';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, MARGIN, ON_PHOTO, TARGET } from '../../ui/theme';
import { Txt } from '../../ui/Txt';
import { useHint } from '../../ui/useHint';
import { ViewSwitch } from '../../ui/ViewSwitch';

/** The other pages get their photos once this one has come to rest. */
const GET_READY_MS = 1200;
/** One view goes out, the other comes in. */
const CHANGE_MS = 340;
/** Three buttons beside each other get close here. */
const NARROW = 390;

const importRecipe = (): void => {
  router.push('/add');
};
const openCollection = (): void => {
  router.push('/collection');
};
const newRecipe = (): void => {
  router.push(`/recipe/${begin().id}`);
};

/**
 * The recipes, in two views of the same place: on the film dial of the camera, where the photo shows what the name at
 * the mark does, or all of them in a list. Head, switch and bar stay where they are, only what lies between them changes.
 */
export default function Recipes() {
  const t = useStrings();
  const { head, foot } = useEdges();
  const window = useWindowDimensions();
  const size = useMemo(() => ({ width: window.width, height: window.height }), [window.width, window.height]);
  const recipes = useApp((state) => state.recipes);
  const { lastRecipe, onCamera, sent, view, paired } = useApp((state) => state.preferences);
  const notice = useApp((state) => state.notice !== undefined);
  const news = useCollection((state) => state.fresh.length > 0);
  const release = useNews((state) => (state.fresh ? state.version : null));
  /** Where the page begins below the head. */
  const line = head + TARGET + (paired ? CAMERA_ROOM : 0);
  const under = line + (release === null ? 0 : NEWS_ROOM);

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

  const empty = recipes.length === 0;
  const inList = view === 'list' && !empty;
  const part = useSharedValue(inList ? 1 : 0);
  // It is made while nobody waits for it, and then stays where it was left.
  const [listThere, setListThere] = useState(inList);
  if (inList && !listThere) setListThere(true);
  useEffect(() => {
    part.value = withTiming(inList ? 1 : 0, {
      duration: CHANGE_MS,
      easing: Easing.inOut(Easing.quad),
      // One view fading into another is no motion.
      reduceMotion: ReduceMotion.Never,
    });
  }, [inList, part]);
  const listed = useAnimatedStyle(() => ({ opacity: part.value }));

  const stage = useStage();
  const step = useSceneStep(stage);
  const focused = useIsFocused();
  const hint = useHint('swipe', focused && !empty && !inList);
  const swipe = useSceneTurn(stage, size.width, hint.done);

  useEffect(() => {
    const later = setTimeout(
      () =>
        void getReady(PHOTO_IDS, [recipePhotoSize(size), size, THUMB]).then(() => {
          setListThere(true);
        }),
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
  const grown = Math.min(LARGEST_DIAL_TEXT, window.fontScale);
  const ends = useMemo(
    () => names.map((name) => nameEnd(lettersOf(name), size.width, grown)),
    [names, size.width, grown],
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
  // The dial goes there without a sound: nobody has turned it.
  const openFromList = useCallback(
    (index: number) => {
      void prefer({ lastRecipe: recipes[index]?.id ?? null });
      open(index);
    },
    [recipes, open],
  );
  const change = useCallback((to: ViewId) => void prefer({ view: to }), []);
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
      <LookPhoto looks={looks} size={size} stage={stage} names={ends} style={StyleSheet.absoluteFill} />
      {/* The sign of the scenes stands one line further down here. */}
      <Sky top={under} />
      {!empty ? (
        <Animated.View
          key="dial"
          entering={FadeIn.duration(FADE_MS)}
          style={StyleSheet.absoluteFill}
          accessibilityElementsHidden={inList}
          importantForAccessibility={inList ? 'no-hide-descendants' : 'auto'}
        >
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
          <View style={[styles.sign, { top: under + 14 }]} pointerEvents="none">
            <SceneSign stage={stage} hint={hint.shown ? t.recipe.swipe : undefined} />
          </View>
          {/* A message stands in the same place. */}
          {!notice && (
            <Animated.View
              entering={FadeIn.duration(FADE_MS)}
              style={[styles.foot, { bottom: foot }]}
              pointerEvents="box-none"
            >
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
            contentContainerStyle={[styles.empty, { paddingTop: under + 20, paddingBottom: foot }]}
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
      {!empty && listThere && (
        <Animated.View
          style={[styles.listed, listed]}
          pointerEvents={inList ? 'auto' : 'none'}
          accessibilityElementsHidden={!inList}
          importantForAccessibility={inList ? 'auto' : 'no-hide-descendants'}
        >
          <RecipeList
            recipes={recipes}
            at={wanted}
            seen={inList}
            top={under}
            foot={foot}
            onOpen={openFromList}
          />
        </Animated.View>
      )}
      {!empty && !notice && (
        <Animated.View entering={FadeIn.duration(FADE_MS)} style={[styles.switch, { bottom: foot }]}>
          <ViewSwitch view={view} part={part} onChange={change} />
        </Animated.View>
      )}
      {release !== null && <NewsLine version={release} top={line + 10} />}
      <CameraLine top={head + TARGET} />
      <View style={[styles.head, { top: head }]} pointerEvents="box-none">
        <FurezMark height={26} />
        <View style={styles.space} />
        <GlassButton
          words={t.collection.title}
          label={news ? `${t.collection.title}, ${t.collection.news}` : t.collection.title}
          news={news}
          narrow={size.width < NARROW}
          onPress={openCollection}
        />
        <GlassButton
          words={t.home.import}
          label={t.add.title}
          narrow={size.width < NARROW}
          onPress={importRecipe}
        />
        <GlassButton icon="plus" label={t.recipe.untitled} onPress={newRecipe} />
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
  foot: { position: 'absolute', left: GLASS_EDGE },
  switch: { position: 'absolute', right: GLASS_EDGE },
  listed: { ...StyleSheet.absoluteFill, backgroundColor: COLOR.black },
  empty: { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: MARGIN },
  emptyText: { marginTop: 8, marginBottom: 28 },
});
