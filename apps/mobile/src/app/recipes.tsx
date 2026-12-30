import type { Recipe } from '@frs/domain';
import { memo, useCallback, useState } from 'react';
import { FlatList, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SoftEdges } from '../../modules/dial-touch';
import { placeOf } from '../core/slots';
import { PHOTO_IDS, type PhotoId } from '../core/stores';
import { THUMB, useThumb } from '../look/thumbs';
import { prefer, useApp, useStrings } from '../state/library';
import { BackEdge } from '../ui/BackEdge';
import { Head, HeadIcon, useEdges } from '../ui/Head';
import { Press } from '../ui/Press';
import { goBack } from '../ui/Screen';
import { COLOR, FADE_MS, LARGEST_TEXT, MARGIN, useAccent } from '../ui/theme';
import { Txt } from '../ui/Txt';

const ROW = THUMB.height + 18;
/** What scrolls away runs out in the free strip under the head. */
const UNDER_HEAD = 14;
const ENDS: [number, number] = [UNDER_HEAD, 0];
const TITLE = 37;
const TITLE_AIR = 18;
/** Whoever stands further down than this finds the list open there. */
const FAR_DOWN = 4;
/** Each recipe has a picture of its own, so that the list is one to recognise things in. */
const SCENES = PHOTO_IDS.filter((id) => id !== 'own');

/** Every recipe at once, to find one. The dial then stands on it. */
export default function AllRecipes() {
  const t = useStrings();
  const { head, foot } = useEdges(true);
  const { fontScale } = useWindowDimensions();
  const recipes = useApp((state) => state.recipes);
  const [start] = useState(() => {
    const { lastRecipe } = useApp.getState().preferences;
    const at = recipes.findIndex(({ id }) => id === lastRecipe);
    return at > FAR_DOWN ? at - 2 : undefined;
  });
  const title = TITLE * Math.min(LARGEST_TEXT, fontScale) + TITLE_AIR;
  const choose = useCallback((id: string): void => {
    void prefer({ lastRecipe: id });
    goBack();
  }, []);
  return (
    <View style={styles.page}>
      <Head left={<HeadIcon icon="back" label={t.common.back} onPress={goBack} />} />
      <SoftEdges ends={ENDS} style={styles.list}>
        <FlatList
          data={recipes}
          keyExtractor={({ id }) => id}
          getItemLayout={(_, index) => ({ length: ROW, offset: UNDER_HEAD + title + index * ROW, index })}
          initialScrollIndex={start}
          renderItem={({ item, index }) => (
            <Row recipe={item} scene={SCENES[index % SCENES.length] ?? 'landscape'} onChoose={choose} />
          )}
          ListHeaderComponent={
            <Txt kind="title" numberOfLines={1} style={[styles.title, { height: title }]}>
              {t.home.all}
            </Txt>
          }
          initialNumToRender={10}
          // A row is light. Whoever has seen it finds it there, however fast the list goes.
          windowSize={31}
          maxToRenderPerBatch={4}
          contentContainerStyle={{ paddingTop: UNDER_HEAD, paddingBottom: foot }}
          scrollIndicatorInsets={{ top: UNDER_HEAD, bottom: foot }}
          automaticallyAdjustsScrollIndicatorInsets={false}
          indicatorStyle="white"
        />
      </SoftEdges>
      <BackEdge onBack={goBack} top={head} />
    </View>
  );
}

const Row = memo(function Row({
  recipe,
  scene,
  onChoose,
}: {
  recipe: Recipe;
  scene: PhotoId;
  onChoose: (id: string) => void;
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
      onPress={() => {
        onChoose(recipe.id);
      }}
      style={styles.row}
    >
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

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  list: { flex: 1, marginTop: -UNDER_HEAD },
  title: { paddingHorizontal: MARGIN },
  row: {
    height: ROW,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: MARGIN,
  },
  photo: { ...THUMB, backgroundColor: COLOR.raised, overflow: 'hidden' },
  words: { flex: 1 },
  name: { fontSize: 20.5, lineHeight: 27 },
});
