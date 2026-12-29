import { normalizeSettings, sameSettings, type Recipe, type RecipeSettings } from '@frs/domain';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useMemo, useState } from 'react';
import { ScrollView, Share, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { rowsOf, type RowId } from '../../core/describe';
import type { PhotoId } from '../../core/stores';
import { LookPhoto } from '../../look/LookPhoto';
import { carry } from '../../state/camera';
import { add, keep, library, ownPhoto, prefer, remove, tell, useApp, useStrings } from '../../state/library';
import { Field } from '../../ui/Field';
import { Button, IconButton, Press } from '../../ui/Press';
import { RowEditor } from '../../ui/RecipeEditor';
import { Passage, Row } from '../../ui/Row';
import { goBack } from '../../ui/Screen';
import { Sheet } from '../../ui/Sheet';
import { COLOR, FADE_MS, FONT, LARGEST_TEXT, MARGIN, TARGET, useAccent } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

/** The type under which iOS knows a recipe file (app.config.ts). */
const RECIPE_TYPE = 'io.github.teiermobi.furez.recipe';
const LONGEST_NAME = 60;
/** Enough for every phone, and quick to draw. */
const OWN_PHOTO_WIDTH = 2400;

export default function RecipePage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useApp((state) => state.recipes.find((entry) => entry.id === id));
  return recipe ? <Editor key={id} recipe={recipe} /> : <Redirect href="/" />;
}

function Editor({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [before, setBefore] = useState(recipe);
  const [open, setOpen] = useState<RowId>();
  const [sheet, setSheet] = useState(false);
  const position = useSharedValue(0);
  const looks = useMemo(() => [recipe.settings], [recipe.settings]);

  const { settings } = recipe;
  const changed =
    !sameSettings(before.settings, settings) ||
    before.name !== recipe.name ||
    before.notes !== recipe.notes ||
    JSON.stringify(before.advice) !== JSON.stringify(recipe.advice);
  const change = (part: Partial<RecipeSettings>): void => {
    void keep({ ...recipe, settings: normalizeSettings({ ...settings, ...part }) });
  };
  const advise = (part: Recipe['advice']): void => {
    void keep({ ...recipe, advice: { ...recipe.advice, ...part } });
  };

  const duplicate = async (): Promise<void> => {
    const { notes, tags, advice, source } = recipe;
    const copy = library.create({
      name: t.recipe.copyOf(recipe.name),
      settings,
      notes,
      tags,
      advice,
      source,
    });
    await add([copy]);
    router.replace(`/recipe/${copy.id}`);
  };
  const shareFile = async (): Promise<void> => {
    const [file] = await library.exportRecipes([recipe], 'fujirecipe');
    if (!file) return;
    const place = new File(Paths.cache, file.fileName);
    place.create({ overwrite: true });
    place.writeSync(file.content);
    await shareAsync(place.uri, { UTI: RECIPE_TYPE });
  };
  const shareText = async (): Promise<void> => {
    const [file] = await library.exportRecipes([recipe], 'text');
    if (file) await Share.share({ message: file.content });
  };

  return (
    <View style={styles.page}>
      <View style={[styles.head, { marginTop: insets.top }]}>
        <IconButton icon="back" label={t.common.back} onPress={goBack} />
        <View style={styles.space} />
        {changed && (
          <Animated.View entering={FadeIn.duration(FADE_MS)}>
            <IconButton
              icon="undo"
              label={t.recipe.revert}
              onPress={() => {
                void keep(before);
              }}
            />
          </Animated.View>
        )}
        <IconButton
          icon="more"
          label={t.common.more}
          onPress={() => {
            setSheet(true);
          }}
        />
      </View>
      {/* Nothing stands on this picture: it shows what the recipe does. */}
      <LookPhoto
        looks={looks}
        position={position}
        style={{ height: Math.round(Math.min((width * 2) / 3, height * 0.31)) }}
        label={t.recipe.preview(recipe.name)}
      />
      <Samples />

      <ScrollView
        style={styles.space}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        indicatorStyle="white"
      >
        <TextInput
          value={recipe.name}
          onChangeText={(name) => {
            void keep({ ...recipe, name });
          }}
          onBlur={() => {
            if (recipe.name.trim() === '') void keep({ ...recipe, name: t.recipe.untitled });
          }}
          accessibilityLabel={t.recipe.name}
          placeholder={t.recipe.untitled}
          placeholderTextColor={COLOR.faint}
          maxLength={LONGEST_NAME}
          maxFontSizeMultiplier={LARGEST_TEXT}
          returnKeyType="done"
          autoCorrect={false}
          selectTextOnFocus={recipe.name === t.recipe.untitled}
          selectionColor={COLOR.chalk}
          keyboardAppearance="dark"
          style={styles.name}
        />
        {rowsOf(settings, t).map((row) => (
          <View key={row.id}>
            <Row
              label={row.label}
              value={row.value}
              open={open === row.id}
              leads={row.id === 'film'}
              onPress={() => {
                if (row.id === 'film') router.push(`/film?id=${recipe.id}`);
                else setOpen(open === row.id ? undefined : row.id);
              }}
            />
            {open === row.id && row.id !== 'film' && (
              <Animated.View entering={FadeIn.duration(FADE_MS)}>
                <RowEditor row={row.id} settings={settings} onChange={change} />
              </Animated.View>
            )}
          </View>
        ))}
        <Passage>{t.recipe.previewNote}</Passage>

        <Txt kind="row" style={styles.part} accessibilityRole="header">
          {t.recipe.whenShooting}
        </Txt>
        <Field
          label={t.recipe.iso}
          value={recipe.advice.iso ?? ''}
          placeholder={t.recipe.unset}
          onChange={(iso) => {
            advise({ iso });
          }}
        />
        <Field
          label={t.recipe.exposure}
          value={recipe.advice.exposureCompensation ?? ''}
          placeholder={t.recipe.unset}
          onChange={(exposureCompensation) => {
            advise({ exposureCompensation });
          }}
        />
        <Field
          label={t.recipe.notes}
          value={recipe.notes}
          placeholder={t.recipe.notesHint}
          long
          onChange={(notes) => {
            void keep({ ...recipe, notes });
          }}
        />
      </ScrollView>

      <View style={[styles.foot, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Button
          label={t.recipe.toCamera}
          onPress={() => {
            setBefore(recipe);
            carry(recipe.id);
            router.dismissTo('/camera');
          }}
        />
      </View>

      <Sheet
        open={sheet}
        onClose={() => {
          setSheet(false);
        }}
        choices={[
          { label: t.recipe.duplicate, run: () => void duplicate() },
          { label: t.recipe.shareFile, run: () => void shareFile() },
          { label: t.recipe.shareText, run: () => void shareText() },
          {
            label: t.recipe.remove,
            warn: true,
            run: () => {
              goBack();
              void remove(recipe);
            },
          },
        ]}
      />
    </View>
  );
}

/** On which photo the preview is shown. The own one never leaves the phone. */
function Samples() {
  const t = useStrings();
  const accent = useAccent();
  const { photo, ownPhoto: own } = useApp((state) => state.preferences);
  const choose = async (id: PhotoId): Promise<void> => {
    if (id !== 'own') return prefer({ photo: id });
    // The first tap shows the photo there is, the second one looks for another.
    if (own !== null && photo !== 'own') return prefer({ photo: 'own' });
    try {
      const picked = await launchImageLibraryAsync({ mediaTypes: ['images'], exif: false });
      const [asset] = picked.assets ?? [];
      if (!asset) return;
      const sized = ImageManipulator.manipulate(asset.uri);
      if (asset.width > OWN_PHOTO_WIDTH) sized.resize({ width: OWN_PHOTO_WIDTH });
      const result = await (await sized.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
      const file = new File(result.uri);
      await ownPhoto.keep(await file.bytes());
      file.delete();
    } catch {
      tell(t.recipe.ownFailed);
    }
  };
  return (
    <View style={styles.samples} accessibilityRole="radiogroup" accessibilityLabel={t.recipe.photo}>
      {(['street', 'portrait', 'landscape', 'own'] as const).map((id) => {
        const here = photo === id;
        return (
          <Press
            key={id}
            accessibilityLabel={t.recipe[id]}
            accessibilityState={{ selected: here }}
            onPress={() => void choose(id)}
            style={styles.sample}
          >
            <Txt
              kind="small"
              color={here ? accent : COLOR.dim}
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
            >
              {t.recipe[id]}
            </Txt>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  space: { flex: 1 },
  head: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: MARGIN - 14 },
  samples: { paddingHorizontal: MARGIN, flexDirection: 'row', justifyContent: 'space-between' },
  sample: { minHeight: TARGET, justifyContent: 'center' },
  content: { paddingTop: 6, paddingBottom: 28 },
  name: {
    fontFamily: FONT.regular,
    fontSize: 30,
    letterSpacing: -0.3,
    color: COLOR.chalk,
    marginHorizontal: MARGIN,
    paddingVertical: 8,
    marginBottom: 6,
  },
  part: { paddingHorizontal: MARGIN, paddingTop: 30, paddingBottom: 6 },
  foot: { paddingHorizontal: MARGIN, paddingTop: 12 },
});
