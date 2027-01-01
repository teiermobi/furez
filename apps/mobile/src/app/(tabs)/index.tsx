import { router } from 'expo-router';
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
import { scheduleOnUI } from 'react-native-worklets';
import { tick } from '../../../modules/dial-touch';
import { clampIndex } from '../../core/dial';
import { wrap } from '../../core/scenes';
import { placeOf } from '../../core/slots';
import { PHOTO_IDS } from '../../core/stores';
import { otherView } from '../../core/views';
import { LookPhoto } from '../../look/LookPhoto';
import { getReady } from '../../look/photos';
import { useNextScene, useSceneStep, useStage } from '../../look/stage';
import { THUMB } from '../../look/thumbs';
import { goToRecipe, showRecipes, useWipe } from '../../look/wipe';
import { useCollection } from '../../state/collection';
import { addStarters, prefer, useApp, useStrings } from '../../state/library';
import { useNews } from '../../state/news';
import { CameraLine } from '../../ui/CameraLine';
import { GlassButton } from '../../ui/Glass';
import { GLASS_EDGE, useEdges } from '../../ui/Head';
import { FurezMark } from '../../ui/Icon';
import { CARD_MARGIN, homeLayout, recipePhotoSize } from '../../ui/layout';
import { NewsLine, NEWS_ROOM } from '../../ui/NewsLine';
import { Button } from '../../ui/Press';
import { COLLECTION_ROOM, CollectionTile, openCollection } from '../../ui/CollectionTile';
import { RecipeList } from '../../ui/RecipeList';
import { CORNER_INSET, CORNER_PHOTO, RecipePhoto, type RecipeName } from '../../ui/RecipePhoto';
import { RecipeRail } from '../../ui/RecipeRail';
import { COLOR, CORNER, FADE_MS, LARGEST_DIAL_TEXT, MARGIN, TARGET } from '../../ui/theme';
import { Thumb } from '../../ui/Thumb';
import { Txt } from '../../ui/Txt';

/** The other pages get their photos once this one has come to rest. */
const GET_READY_MS = 1200;
/** One view goes out, the other comes in. */
const CHANGE_MS = 340;

const addRecipe = (): void => {
  router.push('/add');
};

/**
 * The recipes, in two views of the same place: one photo on which a finger changes the recipe, with all of them in a row
 * below it, or a list. Head and bar stay where they are, only what lies between them changes.
 */
export default function Recipes() {
  const t = useStrings();
  const { head, foot } = useEdges();
  const window = useWindowDimensions();
  const grown = Math.min(LARGEST_DIAL_TEXT, window.fontScale);
  const layout = useMemo(
    () => homeLayout({ width: window.width, height: window.height }, { head, foot, grown }),
    [window.width, window.height, head, foot, grown],
  );
  const recipes = useApp((state) => state.recipes);
  const { lastRecipe, onCamera, sent, view } = useApp((state) => state.preferences);
  const notice = useApp((state) => state.notice !== undefined);
  const news = useCollection((state) => state.fresh.length > 0);
  const release = useNews((state) => (state.fresh ? state.version : null));
  /** A new version is told above the photo, and takes the room from it. */
  const told = release === null ? 0 : NEWS_ROOM;
  const top = layout.top + told;
  const seen = layout.photo.height - told;

  const settings = useMemo(() => recipes.map((recipe) => recipe.settings), [recipes]);
  const wanted = clampIndex(
    recipes.findIndex((recipe) => recipe.id === lastRecipe),
    recipes.length,
  );
  const wipe = useWipe(settings, wanted);
  // The photo says where it goes. Only a change from elsewhere moves it: a new recipe, or one that is gone.
  const shown = useRef({ settings, last: lastRecipe });
  useEffect(() => {
    if (shown.current.settings === settings && shown.current.last === lastRecipe) return;
    shown.current = { settings, last: lastRecipe };
    showRecipes(wipe, settings, wanted);
  }, [settings, lastRecipe, wanted, wipe]);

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
  /** The scene that is seen, or the one it goes over to: the small photos go along. */
  const [scene, setScene] = useState(stage.at);
  const [rested, setRested] = useState(stage.at);
  if (rested !== stage.at) {
    setRested(stage.at);
    setScene(stage.at);
  }
  const nextScene = useNextScene(stage, setScene);
  const step = useSceneStep(stage);

  const tile = useMemo(() => ({ width: layout.tile, height: layout.tile }), [layout.tile]);
  useEffect(() => {
    const later = setTimeout(
      () =>
        void getReady(PHOTO_IDS, [tile, layout.photo, recipePhotoSize(window, head), THUMB]).then(() => {
          setListThere(true);
        }),
      GET_READY_MS,
    );
    return () => {
      clearTimeout(later);
    };
  }, [layout, tile, window, head]);

  const names = useMemo(
    () =>
      recipes.map((recipe): RecipeName => {
        const place = placeOf(recipe, { onCamera, sent });
        const film = t.values.films[recipe.settings.filmSimulation];
        return {
          key: recipe.id,
          name: recipe.name,
          slot: place?.slot,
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
  const go = useCallback(
    (index: number) => {
      tick();
      scheduleOnUI(goToRecipe, wipe, index);
      come(index);
    },
    [wipe, come],
  );
  const open = useCallback(
    (index: number) => {
      const recipe = recipes[index];
      if (recipe) router.push(`/recipe/${recipe.id}`);
    },
    [recipes],
  );
  // The photo goes there unseen: nobody has wiped it.
  const openFromList = useCallback(
    (index: number) => {
      void prefer({ lastRecipe: recipes[index]?.id ?? null });
      open(index);
    },
    [recipes, open],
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

  // A message stands where the row is.
  const row = useAnimatedStyle(
    () => ({
      opacity: withTiming(notice ? 0 : 1, { duration: FADE_MS, reduceMotion: ReduceMotion.Never }),
    }),
    [notice],
  );
  const current = recipes[wanted];
  const other = otherView(view);
  return (
    <View style={styles.page}>
      {current ? (
        <Animated.View
          key="photo"
          entering={FadeIn.duration(FADE_MS)}
          style={StyleSheet.absoluteFill}
          accessibilityElementsHidden={inList}
          importantForAccessibility={inList ? 'no-hide-descendants' : 'auto'}
        >
          <RecipePhoto
            wipe={wipe}
            stage={stage}
            names={names}
            at={wanted}
            layout={layout}
            top={top}
            seen={seen}
            label={t.home.dial}
            hint={t.home.dialHint}
            actions={actions}
            onCome={come}
            onOpen={open}
            onScene={nextScene}
          >
            <Thumb
              scene={stage.ids[wrap(scene + 1, stage.ids.length)] ?? 'landscape'}
              settings={current.settings}
              size={tile}
              corner={CORNER.thumb}
              style={styles.corner}
            />
          </RecipePhoto>
          <View style={[styles.edit, { top: layout.names }]}>
            <GlassButton
              icon="setup"
              label={t.home.edit}
              onPress={() => {
                open(wanted);
              }}
            />
          </View>
          <Animated.View
            style={[styles.row, { top: layout.rail }, row]}
            pointerEvents={notice ? 'none' : 'box-none'}
          >
            <RecipeRail
              recipes={recipes}
              scene={stage.ids[scene] ?? 'landscape'}
              wipe={wipe}
              at={wanted}
              width={window.width - COLLECTION_ROOM}
              tile={layout.tile}
              onGo={go}
            />
            <CollectionTile height={layout.tile} news={news} />
          </Animated.View>
        </Animated.View>
      ) : (
        <Animated.View key="empty" entering={FadeIn.duration(FADE_MS)} style={StyleSheet.absoluteFill}>
          <ScrollView
            contentContainerStyle={[styles.empty, { paddingTop: top, paddingBottom: foot }]}
            alwaysBounceVertical={false}
          >
            <View style={styles.emptyPhoto}>
              <View style={styles.behind}>
                <LookPhoto looks={wipe} size={layout.photo} stage={stage} />
              </View>
            </View>
            <View style={styles.emptyWords}>
              <Txt kind="title">{t.home.emptyTitle}</Txt>
              <Txt style={styles.emptyText}>{t.home.emptyText}</Txt>
              <Button label={t.home.examples} onPress={() => void addStarters()} />
              <Button kind="quiet" label={t.collection.look} onPress={openCollection} />
            </View>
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
            top={head + TARGET + told}
            foot={foot}
            onOpen={openFromList}
          />
        </Animated.View>
      )}
      {release !== null && <NewsLine version={release} top={head + TARGET + 10} />}
      <View style={[styles.head, { top: head }]} pointerEvents="box-none">
        <FurezMark height={26} />
        <View style={styles.camera}>
          <CameraLine />
        </View>
        {!empty && (
          <GlassButton
            icon={other === 'list' ? 'list' : 'view'}
            label={t.home.views[other]}
            onPress={() => void prefer({ view: other })}
          />
        )}
        <GlassButton
          icon="plus"
          // Below the photo the collection says so itself.
          label={news && (inList || empty) ? `${t.add.title}, ${t.collection.news}` : t.add.title}
          news={news && (inList || empty)}
          onPress={addRecipe}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: {
    position: 'absolute',
    left: MARGIN,
    right: GLASS_EDGE,
    height: TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  camera: { flex: 1 },
  corner: {
    position: 'absolute',
    right: CORNER_INSET,
    bottom: CORNER_INSET,
    width: CORNER_PHOTO,
    height: CORNER_PHOTO,
    borderWidth: 1.5,
    borderColor: COLOR.chalk,
  },
  edit: { position: 'absolute', right: GLASS_EDGE },
  row: {
    position: 'absolute',
    left: 0,
    right: GLASS_EDGE,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  listed: { ...StyleSheet.absoluteFill, backgroundColor: COLOR.black },
  empty: { flexGrow: 1 },
  emptyPhoto: {
    flex: 1,
    minHeight: 200,
    marginHorizontal: CARD_MARGIN,
    overflow: 'hidden',
    borderRadius: CORNER.photo,
    borderCurve: 'continuous',
  },
  // The words say how tall it is, not the photo.
  behind: { ...StyleSheet.absoluteFill, justifyContent: 'center' },
  emptyWords: { paddingHorizontal: MARGIN, paddingTop: 24 },
  emptyText: { marginTop: 8, marginBottom: 24 },
});
