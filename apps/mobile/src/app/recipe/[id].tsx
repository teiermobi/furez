import { normalizeSettings, sameSettings, type Recipe, type RecipeSettings } from '@frs/domain';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, ScrollView, Share, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { rowsOf, type Row as RowData, type RowId } from '../../core/describe';
import type { PhotoId } from '../../core/stores';
import { LookPhoto } from '../../look/LookPhoto';
import { fadeToLook, useLooks } from '../../look/looks';
import { carry } from '../../state/camera';
import {
  add,
  keep,
  library,
  ownPhoto,
  prefer,
  remove,
  tell,
  useApp,
  useRecipe,
  useStrings,
} from '../../state/library';
import { Field } from '../../ui/Field';
import { GlassButton } from '../../ui/Glass';
import { recipePhotoSize } from '../../ui/layout';
import { useLive } from '../../ui/live';
import { Button, Press } from '../../ui/Press';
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
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>();
  const recipe = useRecipe(id);
  return recipe ? <Editor key={id} recipe={recipe} begin={edit === '1'} /> : <Redirect href="/" />;
}

/** What a recipe does, to look at; and with one tap the same page to change it. */
function Editor({ recipe, begin }: { recipe: Recipe; begin: boolean }) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [before, setBefore] = useState(recipe);
  const [editing, setEditing] = useState(begin);
  const [open, setOpen] = useState<RowId>();
  const [sheet, setSheet] = useState(false);
  const size = useMemo(() => recipePhotoSize({ width, height }), [width, height]);

  const { settings } = recipe;
  const { iso = '', exposureCompensation: exposure = '' } = recipe.advice;
  const looks = useLooks([settings], 0);
  // A scale has moved the photo already when it hands over its value. Everything else fades over: words, the dials on
  // their own pages, and taking the changes back.
  const developed = useRef(settings);
  useEffect(() => {
    if (sameSettings(developed.current, settings)) return;
    developed.current = settings;
    fadeToLook(looks, settings);
  }, [settings, looks]);
  const changed =
    !sameSettings(before.settings, settings) ||
    before.name !== recipe.name ||
    before.notes !== recipe.notes ||
    JSON.stringify(before.advice) !== JSON.stringify(recipe.advice);
  const choose = (part: Partial<RecipeSettings>): void => {
    void keep({ ...recipe, settings: normalizeSettings({ ...settings, ...part }) });
  };
  const set = (part: Partial<RecipeSettings>): void => {
    developed.current = normalizeSettings({ ...settings, ...part });
    void keep({ ...recipe, settings: developed.current });
  };
  const tap = useCallback(
    (row: RowId): void => {
      setEditing(true);
      if (row === 'film') router.push(`/film?id=${recipe.id}`);
      else if (row === 'whiteBalance') router.push(`/white-balance?id=${recipe.id}`);
      else setOpen((before) => (before === row ? undefined : row));
    },
    [recipe.id],
  );
  const done = (): void => {
    Keyboard.dismiss();
    setOpen(undefined);
    setEditing(false);
    setBefore(recipe);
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
      {/* Nothing is written on this picture: it shows what the recipe does. */}
      <View style={{ marginTop: insets.top }}>
        <LookPhoto looks={looks} size={size} label={t.recipe.preview(recipe.name)} />
        <View style={styles.head} pointerEvents="box-none">
          <GlassButton icon="back" label={t.common.back} onPress={goBack} />
          <View style={styles.space} pointerEvents="none" />
          {editing ? (
            changed && (
              <GlassButton
                icon="undo"
                label={t.recipe.revert}
                onPress={() => {
                  void keep(before);
                }}
              />
            )
          ) : (
            <>
              <GlassButton
                words={t.home.edit}
                label={t.home.edit}
                onPress={() => {
                  setEditing(true);
                }}
              />
              <GlassButton
                icon="more"
                label={t.common.more}
                onPress={() => {
                  setSheet(true);
                }}
              />
            </>
          )}
        </View>
      </View>
      <Samples />

      <ScrollView
        style={styles.space}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        indicatorStyle="white"
      >
        {editing ? (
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
            style={[styles.name, styles.field]}
          />
        ) : (
          <Txt kind="title" style={styles.name}>
            {recipe.name}
          </Txt>
        )}
        {rowsOf(settings, t).map((row) => (
          <Animated.View
            key={row.id}
            layout={LinearTransition.duration(FADE_MS)}
            entering={FadeIn.duration(FADE_MS)}
            exiting={FadeOut.duration(FADE_MS)}
          >
            <Line row={row} open={open === row.id} editing={editing} onPress={tap} />
            {open === row.id && row.id !== 'film' && row.id !== 'whiteBalance' && (
              <Animated.View entering={FadeIn.duration(FADE_MS)} exiting={FadeOut.duration(FADE_MS / 2)}>
                <RowEditor row={row.id} settings={settings} looks={looks} onChoose={choose} onSet={set} />
              </Animated.View>
            )}
          </Animated.View>
        ))}
        <Animated.View layout={LinearTransition.duration(FADE_MS)}>
          {editing ? (
            <>
              <Txt kind="row" style={styles.part} accessibilityRole="header">
                {t.recipe.whenShooting}
              </Txt>
              <Field
                label={t.recipe.iso}
                value={iso}
                placeholder={t.recipe.unset}
                onChange={(value) => {
                  advise({ iso: value });
                }}
              />
              <Field
                label={t.recipe.exposure}
                value={exposure}
                placeholder={t.recipe.unset}
                onChange={(value) => {
                  advise({ exposureCompensation: value });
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
            </>
          ) : (
            <>
              {iso !== '' && <Row label={t.recipe.iso} value={iso} />}
              {exposure !== '' && <Row label={t.recipe.exposure} value={exposure} />}
              {recipe.notes !== '' && <Txt style={styles.notes}>{recipe.notes}</Txt>}
              <Passage>{t.recipe.previewNote}</Passage>
            </>
          )}
        </Animated.View>
      </ScrollView>

      <View style={[styles.foot, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        {editing ? (
          <Button label={t.common.done} onPress={done} />
        ) : (
          <Button
            label={t.recipe.toCamera}
            onPress={() => {
              carry(recipe.id);
              router.dismissTo('/camera');
            }}
          />
        )}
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

/** One value. While a finger is on its scale it says what the finger points to. */
function Line({
  row,
  open,
  editing,
  onPress,
}: {
  row: RowData;
  open: boolean;
  editing: boolean;
  onPress: (row: RowId) => void;
}) {
  const t = useStrings();
  const live = useLive((state) => (open ? state.settings : undefined));
  const value = live ? rowsOf(live, t).find(({ id }) => id === row.id)?.value : undefined;
  return (
    <Row
      label={row.label}
      value={value ?? row.value}
      open={open}
      leads={editing && (row.id === 'film' || row.id === 'whiteBalance')}
      opens={editing && row.id !== 'film' && row.id !== 'whiteBalance'}
      onPress={() => {
        onPress(row.id);
      }}
    />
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
  head: { position: 'absolute', left: 16, right: 16, top: 12, flexDirection: 'row', gap: 12 },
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
  field: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLOR.lineStrong },
  notes: { paddingHorizontal: MARGIN, paddingVertical: 14 },
  part: { paddingHorizontal: MARGIN, paddingTop: 30, paddingBottom: 6 },
  foot: { paddingHorizontal: MARGIN, paddingTop: 12 },
});
