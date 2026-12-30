import type { Recipe } from '@frs/domain';
import { memo, useEffect, useRef, useState } from 'react';
import { FlatList, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SoftEdges } from '../../modules/dial-touch';
import { placeOf } from '../core/slots';
import { PHOTO_IDS, type PhotoId } from '../core/stores';
import { offsetFor } from '../core/views';
import { THUMB, useThumb } from '../look/thumbs';
import { useApp, useStrings } from '../state/library';
import { Mark, Press } from './Press';
import { COLOR, FADE_MS, MARGIN, TARGET, useAccent } from './theme';
import { Txt } from './Txt';

const ROW = THUMB.height + 18;
/** What scrolls away runs out in the free strip under the head. */
const UNDER_HEAD = 14;
const AIR = 6;
/** At the lower end it is gone before the bar with the places begins, and dim where the switch lies on it. */
const OVER_BAR = 14;
const RUNS_OUT = TARGET + OVER_BAR + 12;
/** Each recipe has a picture of its own, so that the list is one to recognise things in. */
const SCENES = PHOTO_IDS.filter((id) => id !== 'own');

/** Every recipe at once, to find one. The mark stands on the one that the dial stands on. */
export function RecipeList({
  recipes,
  at,
  seen,
  top,
  foot,
  onOpen,
}: {
  recipes: readonly Recipe[];
  /** The recipe that both views stand on. */
  at: number;
  /** It waits behind the photo until then. */
  seen: boolean;
  top: number;
  foot: number;
  onOpen: (index: number) => void;
}) {
  const window = useWindowDimensions();
  const room = window.height - top - (foot - OVER_BAR) - UNDER_HEAD - AIR - RUNS_OUT;
  const place = { count: recipes.length, row: ROW, room };
  const [first] = useState(() => Math.floor(offsetFor(at, { ...place, offset: 0 }) / ROW));
  const list = useRef<FlatList<Recipe>>(null);
  const offset = useRef(first * ROW);

  // Whoever comes here finds the recipe in sight, and whoever comes back finds the list as it was.
  const { count } = place;
  useEffect(() => {
    if (!seen) return;
    const to = offsetFor(at, { count, row: ROW, room, offset: offset.current });
    if (Math.abs(to - offset.current) > 1) list.current?.scrollToOffset({ offset: to, animated: false });
  }, [seen, at, count, room]);

  return (
    <SoftEdges ends={ENDS} style={[styles.list, { top, bottom: foot - OVER_BAR }]}>
      <FlatList
        ref={list}
        data={recipes}
        keyExtractor={({ id }) => id}
        getItemLayout={(_, index) => ({ length: ROW, offset: UNDER_HEAD + AIR + index * ROW, index })}
        initialScrollIndex={first > 0 ? first : undefined}
        renderItem={({ item, index }) => (
          <Row
            recipe={item}
            index={index}
            marked={index === at}
            scene={SCENES[index % SCENES.length] ?? 'landscape'}
            onOpen={onOpen}
          />
        )}
        onScroll={({ nativeEvent }) => {
          offset.current = nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={64}
        scrollsToTop={seen}
        initialNumToRender={10}
        // A row is light. Whoever has seen it finds it there, however fast the list goes.
        windowSize={31}
        maxToRenderPerBatch={4}
        contentContainerStyle={styles.rows}
        scrollIndicatorInsets={{ top: UNDER_HEAD, bottom: RUNS_OUT }}
        automaticallyAdjustsScrollIndicatorInsets={false}
        indicatorStyle="white"
      />
    </SoftEdges>
  );
}

const Row = memo(function Row({
  recipe,
  index,
  marked,
  scene,
  onOpen,
}: {
  recipe: Recipe;
  index: number;
  marked: boolean;
  scene: PhotoId;
  onOpen: (index: number) => void;
}) {
  const t = useStrings();
  const accent = useAccent();
  const { onCamera, sent } = useApp((state) => state.preferences);
  const uri = useThumb(scene, recipe.settings);
  // Whoever scrolls back finds the pictures there.
  const [known] = useState(uri !== undefined);
  const place = placeOf(recipe, { onCamera, sent });
  const film = t.values.films[recipe.settings.filmSimulation];
  return (
    <Press
      accessibilityLabel={[place?.slot, recipe.name, film, place?.changed && t.home.changedSince]
        .filter(Boolean)
        .join(', ')}
      accessibilityState={{ selected: marked }}
      onPress={() => {
        onOpen(index);
      }}
      style={styles.row}
    >
      {/* In the same place as on the photo. */}
      <Mark height={32} visible={marked} />
      <View style={styles.photo}>
        {uri !== undefined && (
          <Animated.View entering={known ? undefined : FadeIn.duration(FADE_MS)}>
            <Image source={{ uri }} style={THUMB} fadeDuration={0} />
          </Animated.View>
        )}
      </View>
      <View style={styles.words}>
        <Txt kind="row" numberOfLines={1} style={styles.name}>
          {place && <Txt style={{ color: place.changed ? COLOR.dim : accent }}>{`${place.slot}  `}</Txt>}
          {recipe.name}
        </Txt>
        <Txt kind="small" numberOfLines={1}>
          {film}
        </Txt>
      </View>
    </Press>
  );
});

const ENDS: [number, number] = [UNDER_HEAD, RUNS_OUT];

const styles = StyleSheet.create({
  list: { position: 'absolute', left: 0, right: 0 },
  rows: { paddingTop: UNDER_HEAD + AIR, paddingBottom: RUNS_OUT },
  row: {
    height: ROW,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: MARGIN - 3,
    paddingRight: MARGIN,
  },
  photo: { ...THUMB, marginLeft: 13.5, marginRight: 18, backgroundColor: COLOR.raised, overflow: 'hidden' },
  words: { flex: 1 },
  name: { fontSize: 20.5, lineHeight: 27 },
});
