import { collectionAdvice, type CollectionEntry } from '@frs/domain';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, useSharedValue } from 'react-native-reanimated';
import { useLooks } from '../../look/looks';
import { useOwnStage } from '../../look/stage';
import { take, useCollected, useLanguage, useTaken } from '../../state/collection';
import { useStrings } from '../../state/library';
import { BackEdge } from '../../ui/BackEdge';
import { Head, HeadIcon, useEdges } from '../../ui/Head';
import { Icon } from '../../ui/Icon';
import { Colours } from '../../ui/Colours';
import { CARD_MARGIN, fitting, photoTop, recipePhotoSize } from '../../ui/layout';
import { Button, Mark } from '../../ui/Press';
import { ScenePhoto } from '../../ui/ScenePhoto';
import { goBack } from '../../ui/Screen';
import { Surface } from '../../ui/Surface';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, MARGIN, useAccent } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

const nothing = (): void => undefined;

export default function CollectedPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useCollected(id);
  return recipe ? <Collected recipe={recipe} /> : <Redirect href="/collection" />;
}

/** One recipe of the collection, large: what it does to a photo, what it is for, and the way into the own recipes. */
function Collected({ recipe }: { recipe: CollectionEntry }) {
  const t = useStrings();
  const accent = useAccent();
  const language = useLanguage();
  const own = useTaken().get(recipe.id);
  const window = useWindowDimensions();
  const { head, foot } = useEdges(true);
  const photo = useMemo(
    () => recipePhotoSize({ width: window.width, height: window.height }, head),
    [window.width, window.height, head],
  );
  const { settings, scenes } = recipe;
  const looks = useLooks(settings);
  const stage = useOwnStage(scenes[0] ?? 'landscape');
  const seen = useSharedValue(photoTop(head) + photo.height);
  const typed = useSharedValue(0);

  const name = recipe.name[language];
  const { iso, exposureCompensation } = collectionAdvice(recipe, language);
  const facts = [
    { label: t.values.settings.dynamicRange, value: t.values.dynamicRange[settings.dynamicRange] },
    { label: t.recipe.iso, value: iso },
    { label: t.recipe.exposure, value: exposureCompensation },
  ];
  const small = window.height < 700;
  return (
    <View style={styles.page} onAccessibilityEscape={goBack}>
      <ScenePhoto
        looks={looks}
        size={photo}
        stage={stage}
        head={head}
        seen={seen}
        typed={typed}
        listens
        label={t.recipe.preview(name)}
        onTap={nothing}
      />
      <View style={styles.head} pointerEvents="box-none">
        <Head left={<HeadIcon icon="back" label={t.common.back} onPress={goBack} />} />
      </View>
      <View style={[styles.words, { paddingBottom: foot }]}>
        <View style={styles.title}>
          <Mark height={32} />
          <Txt
            kind="title"
            numberOfLines={1}
            maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
            style={[styles.name, { fontSize: fitting(name, window.width - 2 * MARGIN - INDENT, 34, 24) }]}
          >
            {name}
          </Txt>
        </View>
        <Txt color={COLOR.plain} numberOfLines={2} style={styles.purpose}>
          {recipe.purpose[language]}
        </Txt>
        <Surface style={[styles.facts, small && styles.low]}>
          <View style={styles.film}>
            <View style={styles.fact}>
              <Fact
                label={t.values.settings.filmSimulation}
                value={t.values.films[settings.filmSimulation]}
                large
              />
            </View>
            <Colours settings={settings} />
          </View>
          <View style={styles.others}>
            {facts.map(({ label, value }) => (
              <View key={label} style={styles.fact}>
                <Fact label={label} value={value ?? '–'} />
              </View>
            ))}
          </View>
        </Surface>
        <View style={styles.space} />
        {own && (
          <Animated.View entering={FadeIn.duration(FADE_MS)} style={styles.taken}>
            <Icon name="check" size={19} color={accent} line={1.8} />
            <Txt color={COLOR.plain}>{t.collection.taken}</Txt>
          </Animated.View>
        )}
        <Button
          label={own ? t.collection.open : t.collection.take}
          onPress={() => {
            if (own) router.push(`/recipe/${own.id}`);
            else void take(recipe, language);
          }}
        />
      </View>
      <BackEdge onBack={goBack} top={head} />
    </View>
  );
}

function Fact({ label, value, large = false }: { label: string; value: string; large?: boolean }) {
  return (
    <>
      <Txt kind="tab" maxFontSizeMultiplier={LARGEST_DIAL_TEXT} numberOfLines={1}>
        {label}
      </Txt>
      <Txt
        color={COLOR.chalk}
        maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={large ? styles.large : styles.value}
      >
        {value}
      </Txt>
    </>
  );
}

/** The mark, and the air behind it: as on the first page. */
const INDENT = 14;

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: { position: 'absolute', left: 0, right: 0, top: 0 },
  words: { flex: 1, paddingHorizontal: MARGIN, paddingTop: 12 },
  title: { flexDirection: 'row', alignItems: 'center', gap: INDENT - 2.5 },
  name: { flexShrink: 1, lineHeight: 44, letterSpacing: -0.4 },
  purpose: { paddingLeft: INDENT },
  // As wide as the photo.
  facts: { marginHorizontal: CARD_MARGIN - MARGIN, marginTop: 16, paddingVertical: 10, gap: 8 },
  low: { marginTop: 10, paddingVertical: 6, gap: 4 },
  film: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 8, paddingRight: 20 },
  others: { flexDirection: 'row', paddingHorizontal: 8 },
  fact: { flex: 1, paddingLeft: 12, paddingRight: 4 },
  large: { fontSize: 21, lineHeight: 26, letterSpacing: -0.2 },
  value: { fontSize: 17.5, lineHeight: 23 },
  space: { flex: 1 },
  taken: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingBottom: 14 },
});
