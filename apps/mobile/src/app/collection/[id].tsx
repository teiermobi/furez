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
import { fitting, recipePhotoSize } from '../../ui/layout';
import { Button } from '../../ui/Press';
import { ScenePhoto } from '../../ui/ScenePhoto';
import { goBack } from '../../ui/Screen';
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
    () => recipePhotoSize({ width: window.width, height: window.height }),
    [window.width, window.height],
  );
  const { settings, scenes } = recipe;
  const looks = useLooks([settings], 0);
  const stage = useOwnStage(scenes[0] ?? 'landscape');
  const seen = useSharedValue(photo.height);
  const typed = useSharedValue(0);

  const name = recipe.name[language];
  const { iso, exposureCompensation } = collectionAdvice(recipe, language);
  const facts = [
    { key: 'film', text: t.values.films[settings.filmSimulation], strong: true },
    { key: 'range', text: t.values.dynamicRange[settings.dynamicRange], strong: true },
    { key: 'iso', text: iso && `${t.recipe.iso} ${iso}`, strong: false },
    {
      key: 'exposure',
      text: exposureCompensation && `${t.recipe.exposure} ${exposureCompensation}`,
      strong: false,
    },
  ];
  return (
    <View style={styles.page} onAccessibilityEscape={goBack}>
      <ScenePhoto
        clean
        looks={looks}
        size={photo}
        stage={stage}
        top={head}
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
        <Txt
          kind="title"
          numberOfLines={1}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
          style={[styles.name, { fontSize: fitting(name, window.width - 2 * MARGIN, 34, 26) }]}
        >
          {name}
        </Txt>
        <Txt color={COLOR.plain}>{recipe.purpose[language]}</Txt>
        <View style={styles.facts}>
          {facts.map(({ key, text, strong }) => (
            <Txt
              key={key}
              kind="small"
              color={strong ? COLOR.chalk : COLOR.dim}
              maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={styles.fact}
            >
              {text ?? ''}
            </Txt>
          ))}
        </View>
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

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: { position: 'absolute', left: 0, right: 0, top: 0 },
  words: { flex: 1, paddingHorizontal: MARGIN, paddingTop: 20 },
  name: { lineHeight: 42, letterSpacing: -0.6 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, marginTop: 20 },
  fact: { width: '50%', paddingRight: 8 },
  space: { flex: 1 },
  taken: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingBottom: 14 },
});
