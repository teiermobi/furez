import type { Recipe } from '@frs/domain';
import { memo, useCallback, useState } from 'react';
import { StyleSheet, View, type FlatList } from 'react-native';
import Animated, {
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import type { PhotoId } from '../core/stores';
import { railOffset } from '../core/views';
import type { Wipe } from '../look/wipe';
import { Press } from './Press';
import { CORNER, MARGIN, useAccent } from './theme';
import { Thumb } from './Thumb';

const GAP = 8;
/** Wherever somebody has scrolled the row, it comes back to the recipe within this time (ms), for the most part. */
const COMES_BACK_MS = 90;
const FRAME_MS = 64;

/**
 * All recipes in a row, each on the same photo. The ring goes along with the finger on the large one, and the row with
 * it. A tap goes straight to a recipe.
 */
export function RecipeRail({
  recipes,
  scene,
  wipe: { between },
  at,
  width,
  tile,
  onGo,
}: {
  recipes: readonly Recipe[];
  scene: PhotoId;
  wipe: Wipe;
  at: number;
  width: number;
  tile: number;
  onGo: (index: number) => void;
}) {
  const accent = useAccent();
  const step = tile + GAP;
  const row = { count: recipes.length, step, tile, width, margin: MARGIN };
  const [first] = useState(() => railOffset(at, row));
  const [begins] = useState(() => Math.max(0, Math.floor((first - MARGIN) / step)));

  const list = useAnimatedRef<FlatList<Recipe>>();
  const offset = useSharedValue(first);
  const scrolled = useSharedValue(false);
  const away = useSharedValue(0);
  const time = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({
    onScroll: ({ contentOffset }) => {
      offset.value = contentOffset.x;
    },
    onBeginDrag: () => {
      scrolled.value = true;
    },
  });
  /** Between two recipes as far apart as they are. */
  const place = useDerivedValue(() => {
    const { left, right, part } = between.value;
    return left + (right - left) * part;
  });
  useAnimatedReaction(
    () => place.value,
    (now, before) => {
      if (before === null || now === before) return;
      if (scrolled.value) {
        scrolled.value = false;
        away.value = offset.value - railOffset(before, row);
        time.value = Date.now();
      }
      const passed = Math.min(FRAME_MS, Date.now() - time.value);
      time.value = Date.now();
      away.value *= Math.exp(-passed / COMES_BACK_MS);
      scrollTo(list, railOffset(now, row) + away.value, 0, false);
    },
    [row.count, step, width],
  );
  const ring = useAnimatedStyle(() => ({ transform: [{ translateX: place.value * step }] }), [step]);

  const draw = useCallback(
    ({ item, index }: { item: Recipe; index: number }) => (
      <Tile recipe={item} index={index} scene={scene} tile={tile} onGo={onGo} />
    ),
    [scene, tile, onGo],
  );
  return (
    // VoiceOver changes the recipe on the photo, and finds all of them by name in the list.
    <View
      style={{ width, height: tile }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.FlatList
        ref={list}
        horizontal
        data={recipes}
        keyExtractor={({ id }) => id}
        renderItem={draw}
        getItemLayout={(_, index) => ({ length: step, offset: MARGIN + index * step, index })}
        contentOffset={{ x: first, y: 0 }}
        ListHeaderComponent={
          <Animated.View
            style={[styles.ring, { width: tile, height: tile, borderColor: accent }, ring]}
            pointerEvents="none"
          />
        }
        // Over the small photos, not under them.
        ListHeaderComponentStyle={styles.above}
        onScroll={onScroll}
        scrollEventThrottle={16}
        // Drawn from here on; where the row stands says the offset.
        initialScrollIndex={begins}
        initialNumToRender={10}
        windowSize={9}
        showsHorizontalScrollIndicator={false}
        scrollsToTop={false}
        contentContainerStyle={{ paddingLeft: MARGIN, paddingRight: MARGIN - GAP }}
      />
      <View style={styles.runsOut} pointerEvents="none" />
    </View>
  );
}

const Tile = memo(function Tile({
  recipe: { name, settings },
  index,
  scene,
  tile,
  onGo,
}: {
  recipe: Recipe;
  index: number;
  scene: PhotoId;
  tile: number;
  onGo: (index: number) => void;
}) {
  return (
    <Press
      accessibilityLabel={name}
      onPress={() => {
        onGo(index);
      }}
      style={{ paddingRight: GAP }}
    >
      <Thumb scene={scene} settings={settings} size={{ width: tile, height: tile }} corner={CORNER.tile} />
    </Press>
  );
});

const styles = StyleSheet.create({
  /** It goes on under what stands beside it. */
  runsOut: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 24,
    experimental_backgroundImage: 'linear-gradient(to right, rgba(0,0,0,0) 0%, rgb(0,0,0) 100%)',
  },
  above: { width: 0, zIndex: 1 },
  ring: { position: 'absolute', borderWidth: 2, borderRadius: CORNER.tile, borderCurve: 'continuous' },
});
