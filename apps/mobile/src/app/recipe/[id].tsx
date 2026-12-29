import { normalizeSettings, sameSettings, type Recipe, type RecipeSettings } from '@frs/domain';
import { File, Paths } from 'expo-file-system';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from 'react-native';
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SoftEdges, tick } from '../../../modules/dial-touch';
import { neutral, rowsOf, sectionsOf, type Row as RowData, type RowId } from '../../core/describe';
import { fadeToLook, useLooks } from '../../look/looks';
import { carry } from '../../state/camera';
import {
  add,
  keep,
  library,
  recipeOf,
  remove,
  tell,
  useApp,
  useRecipe,
  useStrings,
} from '../../state/library';
import { Field } from '../../ui/Field';
import { Head, HeadIcon, useEdges } from '../../ui/Head';
import { Icon } from '../../ui/Icon';
import { recipePhotoSize } from '../../ui/layout';
import { useLive } from '../../ui/live';
import { Button, Press } from '../../ui/Press';
import { RowEditor } from '../../ui/RecipeEditor';
import { Passage, Row } from '../../ui/Row';
import { ScenePhoto } from '../../ui/ScenePhoto';
import { goBack } from '../../ui/Screen';
import { Sheet } from '../../ui/Sheet';
import { COLOR, FADE_MS, FONT, LARGEST_DIAL_TEXT, MARGIN, SOFT, TARGET } from '../../ui/theme';
import { Txt } from '../../ui/Txt';
import { useHint } from '../../ui/useHint';

/** The type under which iOS knows a recipe file (app.config.ts). */
const RECIPE_TYPE = 'io.github.teiermobi.furez.recipe';
const LONGEST_NAME = 60;
/** Two taps within this time (ms) are one: the value goes back to where it was made. */
const DOUBLE_MS = 280;
/** The lines run out softly under the photo and over the button. */
const ENDS: [number, number] = [SOFT, SOFT];
/** The rows with a scale of ticks. */
const SCALES: readonly RowId[] = [
  'kelvin',
  'shift',
  'highlight',
  'shadow',
  'color',
  'tint',
  'sharpness',
  'noiseReduction',
  'clarity',
];

const same = (a: Recipe, b: Recipe): boolean =>
  sameSettings(a.settings, b.settings) &&
  a.name === b.name &&
  a.notes === b.notes &&
  JSON.stringify(a.advice) === JSON.stringify(b.advice);

export default function RecipePage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useRecipe(id);
  return recipe ? <Editor key={id} recipe={recipe} /> : <Redirect href="/" />;
}

/**
 * A recipe, to look at and to change in one: a value is tapped and opens right below itself. Every change is kept at
 * once, so nothing can get lost; what stands here from the beginning can be brought back.
 */
function Editor({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  const window = useWindowDimensions();
  const { foot } = useEdges(true);
  const [before, setBefore] = useState(recipe);
  /** Nobody has seen it yet: throwing its changes away takes it away. */
  const [fresh, setFresh] = useState(() => useApp.getState().draft?.id === recipe.id);
  const [open, setOpen] = useState<RowId>();
  const [sheet, setSheet] = useState(false);
  const [room, setRoom] = useState(0);
  const size = useMemo(() => recipePhotoSize(window), [window]);

  const { settings } = recipe;
  const { iso = '', exposureCompensation: exposure = '' } = recipe.advice;
  const changed = !same(before, recipe);
  const looks = useLooks([settings], 0);
  // A scale and a wheel have moved the photo already when they hand over their value. Everything else fades over: words,
  // and taking changes back.
  const developed = useRef(settings);
  useEffect(() => {
    if (sameSettings(developed.current, settings)) return;
    developed.current = settings;
    fadeToLook(looks, settings);
  }, [settings, looks]);
  const choose = (part: Partial<RecipeSettings>): void => {
    void keep({ ...recipe, settings: normalizeSettings({ ...settings, ...part }) });
  };
  const set = (part: Partial<RecipeSettings>): void => {
    developed.current = normalizeSettings({ ...settings, ...part });
    void keep({ ...recipe, settings: developed.current });
  };
  const advise = (part: Recipe['advice']): void => {
    void keep({ ...recipe, advice: { ...recipe.advice, ...part } });
  };

  // Whoever leaves in the middle keeps the changes, and is told so with the way back.
  const left = useRef({ before, changed: false });
  useEffect(() => {
    left.current = { before, changed: changed && !fresh };
  }, [before, changed, fresh]);
  useEffect(
    () => () => {
      const { before: old, changed: open } = left.current;
      const now = recipeOf(old.id);
      if (!open || !now) return;
      const { t: words } = useApp.getState();
      tell(words.recipe.saved(now.name), { label: words.common.undo, run: () => void keep(old) });
    },
    [],
  );
  const done = (): void => {
    Keyboard.dismiss();
    setOpen(undefined);
    setFresh(false);
    setBefore(recipe);
  };
  const discard = (): void => {
    Keyboard.dismiss();
    setOpen(undefined);
    if (fresh) {
      goBack();
      void remove(recipe);
      return;
    }
    void keep(before);
    tell(t.recipe.discarded, { label: t.common.undo, run: () => void keep(recipe) });
  };

  const list = useRef<ScrollViewInstance>(null);
  const scrolled = useRef(0);
  /** An opened row comes into sight with everything below it. */
  const show = (y: number, height: number): void => {
    const end = y + height + SOFT - room;
    if (y < scrolled.current) list.current?.scrollTo({ y: Math.max(0, y - SOFT) });
    else if (end > scrolled.current) list.current?.scrollTo({ y: Math.min(end, y - SOFT) });
  };
  const tapped = useRef<{ row?: RowId; at: number; closing?: ReturnType<typeof setTimeout> }>({ at: 0 });
  const resetHint = useHint('reset', open !== undefined && SCALES.includes(open));
  const tap = (row: RowId, onValue: boolean): void => {
    const { row: last, at, closing } = tapped.current;
    const now = Date.now();
    // The second of two taps on a value: `reset` takes care of it.
    if (onValue && last === row && now - at < DOUBLE_MS) return;
    clearTimeout(closing);
    tapped.current = { row, at: now };
    if (open !== row) setOpen(row);
    else if (onValue)
      tapped.current.closing = setTimeout(() => {
        setOpen(undefined);
      }, DOUBLE_MS);
    else setOpen(undefined);
  };
  const reset = (row: RowId): void => {
    clearTimeout(tapped.current.closing);
    setOpen(row);
    tick();
    resetHint.done();
    choose(neutral(row, settings));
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
      <Head
        left={<HeadIcon icon="back" label={t.common.back} onPress={goBack} />}
        middle={<Name recipe={recipe} />}
        right={
          <HeadIcon
            icon="more"
            label={t.common.more}
            onPress={() => {
              setSheet(true);
            }}
          />
        }
      />
      <ScenePhoto looks={looks} size={size} label={t.recipe.preview(recipe.name)} />

      <View
        style={styles.space}
        onLayout={({ nativeEvent }) => {
          setRoom(nativeEvent.layout.height);
        }}
      >
        <SoftEdges ends={ENDS} style={styles.space}>
          <ScrollView
            ref={list}
            style={styles.space}
            contentContainerStyle={styles.content}
            onScroll={({ nativeEvent }) => {
              scrolled.current = nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={50}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
            showsVerticalScrollIndicator={false}
          >
            {sectionsOf(settings, t).flatMap(({ id, rows }) => [
              <Animated.View key={id} layout={LinearTransition.duration(FADE_MS)}>
                <Section>{t.recipe.sections[id]}</Section>
              </Animated.View>,
              ...rows.map((row) => (
                <Animated.View
                  key={row.id}
                  layout={LinearTransition.duration(FADE_MS)}
                  entering={FadeIn.duration(FADE_MS)}
                  exiting={FadeOut.duration(FADE_MS)}
                  onLayout={({ nativeEvent: { layout } }) => {
                    if (open === row.id) show(layout.y, layout.height);
                  }}
                >
                  <Line row={row} open={open === row.id} onPress={tap} onReset={reset} />
                  {open === row.id && (
                    <Animated.View
                      entering={FadeIn.duration(FADE_MS)}
                      exiting={FadeOut.duration(FADE_MS / 2)}
                    >
                      <RowEditor
                        row={row.id}
                        settings={settings}
                        looks={looks}
                        onChoose={choose}
                        onSet={set}
                      />
                      {resetHint.shown && <Passage>{t.recipe.resetHint}</Passage>}
                    </Animated.View>
                  )}
                </Animated.View>
              )),
            ])}
            <Animated.View layout={LinearTransition.duration(FADE_MS)}>
              <Section>{t.recipe.whenShooting}</Section>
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
              <Passage>{t.recipe.previewNote}</Passage>
            </Animated.View>
          </ScrollView>
        </SoftEdges>
      </View>

      <View style={[styles.foot, { marginBottom: foot }]}>
        {changed ? (
          <Animated.View
            key="changed"
            entering={FadeIn.duration(FADE_MS)}
            exiting={FadeOut.duration(FADE_MS)}
            style={styles.choices}
          >
            <Press accessibilityLabel={t.recipe.discard} onPress={discard} style={styles.discard}>
              <Txt kind="row" color={COLOR.plain} numberOfLines={1}>
                {t.recipe.discard}
              </Txt>
            </Press>
            <View style={styles.done}>
              <Button label={t.common.done} onPress={done} />
            </View>
          </Animated.View>
        ) : (
          !fresh && (
            <Animated.View
              key="camera"
              entering={FadeIn.duration(FADE_MS)}
              exiting={FadeOut.duration(FADE_MS)}
              style={styles.choice}
            >
              <Button
                label={t.recipe.toCamera}
                onPress={() => {
                  carry(recipe.id);
                  router.dismissTo('/camera');
                }}
              />
            </Animated.View>
          )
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

/** The name in the head of the page. The pen says that it can be changed. */
function Name({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  const input = useRef<TextInputInstance>(null);
  const [writing, setWriting] = useState(false);
  return (
    <View style={styles.name}>
      <TextInput
        ref={input}
        value={recipe.name}
        onChangeText={(name) => {
          void keep({ ...recipe, name });
        }}
        onFocus={() => {
          setWriting(true);
        }}
        onBlur={() => {
          setWriting(false);
          if (recipe.name.trim() === '') void keep({ ...recipe, name: t.recipe.untitled });
        }}
        accessibilityLabel={t.recipe.name}
        placeholder={t.recipe.untitled}
        placeholderTextColor={COLOR.faint}
        maxLength={LONGEST_NAME}
        maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
        returnKeyType="done"
        autoCorrect={false}
        selectTextOnFocus={recipe.name === t.recipe.untitled}
        selectionColor={COLOR.chalk}
        keyboardAppearance="dark"
        style={styles.input}
      />
      {!writing && (
        <Press
          accessible={false}
          onPress={() => {
            input.current?.focus();
          }}
          hitSlop={8}
          style={styles.pen}
        >
          <Icon name="pen" size={17} color={COLOR.faint} />
        </Press>
      )}
    </View>
  );
}

function Section({ children }: { children: string }) {
  return (
    <Txt style={styles.section} accessibilityRole="header">
      {children}
    </Txt>
  );
}

/** One value. While a finger is on its scale it says what the finger points to. */
function Line({
  row,
  open,
  onPress,
  onReset,
}: {
  row: RowData;
  open: boolean;
  onPress: (row: RowId, onValue: boolean) => void;
  onReset: (row: RowId) => void;
}) {
  const t = useStrings();
  const { width } = useWindowDimensions();
  // Two quick taps are one for the system, but not always two for a button.
  const twice = useTapGesture({
    numberOfTaps: 2,
    maxDelay: DOUBLE_MS,
    onActivate: ({ x }) => {
      'worklet';
      if (x > width / 2) scheduleOnRN(onReset, row.id);
    },
  });
  const live = useLive((state) => (open ? state.settings : undefined));
  const value = live ? rowsOf(live, t).find(({ id }) => id === row.id)?.value : undefined;
  return (
    <GestureDetector gesture={twice}>
      <View collapsable={false}>
        <Row
          label={row.label}
          value={value ?? row.value}
          open={open}
          opens
          onPress={(onValue) => {
            onPress(row.id, onValue);
          }}
          onReset={{
            label: t.recipe.reset,
            run: () => {
              onReset(row.id);
            },
          }}
        />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  space: { flex: 1 },
  name: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  input: {
    flexShrink: 1,
    minWidth: 40,
    height: TARGET,
    paddingVertical: 0,
    fontFamily: FONT.regular,
    fontSize: 21,
    letterSpacing: -0.2,
    textAlign: 'center',
    color: COLOR.chalk,
  },
  pen: { height: TARGET, justifyContent: 'center', paddingLeft: 8 },
  content: { paddingBottom: SOFT + 8 },
  section: {
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.2,
    color: COLOR.chalk,
    paddingHorizontal: MARGIN,
    paddingTop: SOFT,
    paddingBottom: 2,
  },
  foot: { height: 56, marginTop: 4, marginHorizontal: MARGIN },
  choice: { ...StyleSheet.absoluteFill },
  choices: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  // On the line where every word of the page begins.
  discard: { justifyContent: 'center', paddingRight: 28 },
  done: { flex: 1 },
});
