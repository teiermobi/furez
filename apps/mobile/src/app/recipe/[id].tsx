import { normalizeSettings, sameSettings, type Recipe } from '@frs/domain';
import { File, Paths } from 'expo-file-system';
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  Pressable,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { controlsOf, type Control } from '../../core/controls';
import { fadeToLook, useLooks } from '../../look/looks';
import { useStage } from '../../look/stage';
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
import { Head, HeadIcon, useEdges } from '../../ui/Head';
import { BUTTON, recipeLayout, singleLayout } from '../../ui/layout';
import { Overview } from '../../ui/Overview';
import { Button } from '../../ui/Press';
import { chooseOwn, ScenePhoto } from '../../ui/ScenePhoto';
import { goBack } from '../../ui/Screen';
import { Setting, type Hands } from '../../ui/Setting';
import { Sheet } from '../../ui/Sheet';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, LARGEST_TEXT, MARGIN, TARGET } from '../../ui/theme';
import { Title, type TitleInstance } from '../../ui/Title';
import { useOneSetting } from '../../ui/useOneSetting';

/** The type under which iOS knows a recipe file (app.config.ts). */
const RECIPE_TYPE = 'io.github.teiermobi.furez.recipe';
/** Changes of one number that follow each other this fast (ms) are taken back together. */
const JOINED_MS = 1500;
/** How far everything else steps back while the name is written. */
const UNDER_KEYS = 0.55;
const GROUND = 150;
/** The way back stays, also from a new recipe nobody wants after all. */
const HEAD_UNDER_KEYS = 0.4;

const endWriting = (): void => {
  Keyboard.dismiss();
};

/** What can be changed on this page, and brought back. Notes have a page of their own. */
type State = Pick<Recipe, 'name' | 'settings'>;
const same = (a: State, b: State): boolean => a.name === b.name && sameSettings(a.settings, b.settings);

export default function RecipePage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useRecipe(id);
  return recipe ? <Editor key={id} recipe={recipe} /> : <Redirect href="/" />;
}

/**
 * A recipe: its photo, its name and all of its settings. A tap on one of them, and the page is about that one alone.
 * Every change is kept at once, so nothing can get lost and nothing has to be finished; the way back is a sign beside
 * the menu.
 */
function Editor({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  const window = useWindowDimensions();
  const { head, foot } = useEdges(true);
  const grown = Math.min(LARGEST_TEXT, window.fontScale);
  const still = useReducedMotion();
  const layout = useMemo(
    () => recipeLayout({ width: window.width, height: window.height }, foot, { grown, still }),
    [window.width, window.height, foot, grown, still],
  );
  const [before] = useState<State>(recipe);
  /** Nobody has seen it yet: it begins with its name. */
  const [fresh] = useState(() => useApp.getState().draft?.id === recipe.id);
  const [steps, setSteps] = useState<readonly State[]>([]);
  const [writing, setWriting] = useState(false);
  const [sheet, setSheet] = useState(false);
  const title = useRef<TitleInstance>(null);
  const stage = useStage(true);
  /** 1 while the name is written. */
  const typed = useSharedValue(0);

  const { settings, name } = recipe;
  const changed = !same(before, recipe);
  const looks = useLooks([settings], 0);
  // Under a finger the photo has gone along already. Everything else fades over.
  const developed = useRef(settings);
  useEffect(() => {
    if (sameSettings(developed.current, settings)) return;
    developed.current = settings;
    fadeToLook(looks, settings);
  }, [settings, looks]);

  const now = useRef(recipe);
  useEffect(() => {
    now.current = recipe;
  }, [recipe]);
  const put = useCallback((state: Partial<State>): void => {
    now.current = { ...now.current, ...state };
    void keep(now.current);
  }, []);
  const latest = useRef<{ joined: string | undefined; at: number }>({ joined: undefined, at: 0 });
  const remember = useCallback((joined?: string): void => {
    const { joined: before, at } = latest.current;
    latest.current = { joined, at: Date.now() };
    if (joined !== undefined && joined === before && Date.now() - at < JOINED_MS) return;
    const { name: old, settings: was } = now.current;
    setSteps((all) => [...all, { name: old, settings: was }]);
  }, []);
  const hands = useMemo(
    (): Hands => ({
      show: (next) => {
        fadeToLook(looks, normalizeSettings(next));
      },
      set: (next, { joined, shown }) => {
        const tidy = normalizeSettings(next);
        if (shown) developed.current = tidy;
        remember(joined);
        put({ settings: tidy });
      },
    }),
    [looks, put, remember],
  );
  const undo = (): void => {
    const last = steps.at(-1);
    if (!last) return;
    latest.current.joined = undefined;
    setSteps(steps.slice(0, -1));
    put(last);
  };
  /** One step like any other, so the sign beside the menu takes it back as well. */
  const restore = (): void => {
    remember();
    put({ name: before.name, settings: before.settings });
  };

  // Whoever leaves with changes is told that they are kept, and how to take them back.
  const left = useRef({ id: recipe.id, before, changed: false });
  useEffect(() => {
    left.current = { id: recipe.id, before, changed: changed && !fresh };
  }, [recipe.id, before, changed, fresh]);
  useEffect(
    () => () => {
      const { id, before: old, changed: tells } = left.current;
      const last = recipeOf(id);
      if (!tells || !last) return;
      const { t: words } = useApp.getState();
      tell(words.recipe.saved(last.name), {
        label: words.common.undo,
        run: () => void keep({ ...(recipeOf(id) ?? last), ...old }),
      });
    },
    [],
  );

  const write = useCallback(
    (on: boolean): void => {
      setWriting(on);
      typed.value = withTiming(on ? 1 : 0, { duration: FADE_MS, reduceMotion: ReduceMotion.Never });
    },
    [typed],
  );

  const controls = useMemo(() => controlsOf(settings, t), [settings, t]);
  const one = useOneSetting();
  const { id: wanted, on, part, open, close } = one;
  const found = controls.find((control) => control.id === wanted);
  // It stays on the page while it goes, also when the recipe does not have it any more.
  const [kept, setKept] = useState<Control>();
  if (found && found !== kept) setKept(found);
  const control = found ?? kept;
  const missing = on && !found;
  useEffect(() => {
    if (missing) close();
  }, [missing, close]);

  const single = control && singleLayout(layout, control);
  const tall = useSharedValue(layout.overview.photo);
  const reach = single?.photo;
  useEffect(() => {
    if (reach === undefined) return;
    // While all settings are in sight nobody sees this.
    tall.value =
      part.value === 0 ? reach : withTiming(reach, { duration: FADE_MS, reduceMotion: ReduceMotion.Never });
  }, [reach, tall, part]);
  const least = layout.overview.photo;
  const seen = useDerivedValue(() => interpolate(part.value, [0, 1], [least, tall.value]), [least]);
  const page = useAnimatedStyle(() => ({ transform: [{ translateY: seen.value }] }));
  const all = useAnimatedStyle(() => ({ opacity: interpolate(part.value, [0, 0.5], [1, 0], 'clamp') }));
  const alone = useAnimatedStyle(() => ({ opacity: interpolate(part.value, [0.5, 1], [0, 1], 'clamp') }));

  // VoiceOver goes along: to the setting, and back to where it was.
  const heading = useRef<ViewInstance>(null);
  const cell = useRef<ViewInstance>(null);
  const was = useRef(false);
  useEffect(() => {
    if (was.current === on) return;
    was.current = on;
    const target = on ? heading : cell;
    const later = setTimeout(() => {
      if (target.current) AccessibilityInfo.sendAccessibilityEvent(target.current, 'focus');
    }, 2 * FADE_MS);
    return () => {
      clearTimeout(later);
    };
  }, [on]);
  const last = useMemo(() => ({ id: wanted, ref: cell }), [wanted]);

  const toCamera = async (): Promise<void> => {
    // An untouched new recipe is not one of the others yet.
    if (useApp.getState().draft?.id === recipe.id) await keep(recipe);
    carry(recipe.id);
    router.dismissTo('/camera');
  };
  const duplicate = async (): Promise<void> => {
    const { notes, tags, advice, source } = recipe;
    const copy = library.create({ name: t.recipe.copyOf(name), settings, notes, tags, advice, source });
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
  const ownPhoto = useApp((state) => state.preferences.ownPhoto !== null);
  const onOwn = ownPhoto && stage.ids[stage.at] === 'own';

  return (
    <View
      style={styles.page}
      onAccessibilityEscape={() => {
        if (on) close();
        else goBack();
      }}
    >
      {/* Then the edge of the screen leads back to all settings first. */}
      <Stack.Screen options={{ gestureEnabled: !on }} />
      <ScenePhoto
        looks={looks}
        size={layout.photo}
        stage={stage}
        top={head}
        seen={seen}
        typed={typed}
        listens={!writing}
        label={t.recipe.preview(name)}
        onTap={close}
      >
        <Shade typed={typed} />
        {writing && <Pressable accessible={false} onPress={endWriting} style={StyleSheet.absoluteFill} />}
        <Part seen={all} rests={on} style={StyleSheet.absoluteFill}>
          <View style={[styles.whole, styles.ground, { top: least - GROUND }]} pointerEvents="none" />
          <Title
            ref={title}
            name={name}
            fresh={fresh}
            top={layout.overview.title}
            letters={(layout.small ? 30 : 34) * Math.min(LARGEST_DIAL_TEXT, grown)}
            onWrite={write}
            onBegin={remember}
            onName={(next) => {
              put({ name: next });
            }}
          />
        </Part>
      </ScenePhoto>

      {/* The black of the page moves up and down over the photo; nothing on it moves. */}
      <Animated.View style={[styles.whole, styles.black, { height: window.height }, page]} />

      <Quiet typed={typed} fades={HEAD_UNDER_KEYS} style={[styles.whole, { top: 0 }]}>
        <Head
          left={<HeadIcon icon="back" label={t.common.back} onPress={on ? close : goBack} />}
          right={
            <>
              {steps.length > 0 && (
                <Animated.View entering={FadeIn.duration(FADE_MS)} exiting={FadeOut.duration(FADE_MS)}>
                  <HeadIcon icon="undo" label={t.common.undo} onPress={undo} />
                </Animated.View>
              )}
              <HeadIcon
                icon="more"
                label={t.common.more}
                onPress={() => {
                  setSheet(true);
                }}
              />
            </>
          }
        />
      </Quiet>

      <Quiet typed={typed} rests={writing} style={StyleSheet.absoluteFill}>
        <Part seen={all} rests={on} style={[styles.whole, { top: layout.overview.top }]}>
          <Overview controls={controls} layout={layout} last={last} onOpen={open} />
        </Part>
        <Part seen={all} rests={on} style={[styles.button, { top: layout.button }]}>
          <Button label={t.recipe.toCamera} onPress={() => void toCamera()} />
        </Part>
        {control && single && (
          <Part seen={alone} rests={!on} style={[styles.whole, { top: single.top }]}>
            <Setting
              key={control.id}
              heading={heading}
              control={control}
              settings={settings}
              layout={layout}
              single={single}
              hands={hands}
            />
          </Part>
        )}
        <Part seen={alone} rests={!on} style={[styles.button, { top: layout.button }]}>
          <Button kind="line" label={t.common.done} onPress={close} />
        </Part>
      </Quiet>

      {on && (
        <GestureDetector gesture={one.back}>
          <View style={[styles.edge, { top: head + TARGET }]} collapsable={false} />
        </GestureDetector>
      )}

      {writing && (
        <Pressable
          accessible={false}
          onPress={endWriting}
          style={[styles.whole, { top: layout.overview.top, bottom: 0 }]}
        />
      )}

      <Sheet
        open={sheet}
        onClose={() => {
          setSheet(false);
        }}
        choices={[
          {
            label: t.recipe.rename,
            run: () => {
              if (on) close();
              title.current?.write();
            },
          },
          {
            label: t.recipe.notesTitle,
            run: () => {
              router.push(`/notes?id=${recipe.id}`);
            },
          },
          ...(onOwn ? [{ label: t.recipe.otherOwn, run: () => void chooseOwn(t) }] : []),
          { label: t.recipe.restore, disabled: !changed, run: restore },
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

type Styles = StyleProp<ViewStyle>;
type Seen = ReturnType<typeof useAnimatedStyle<{ opacity: number }>>;

/** All settings, or the one: whichever is not in sight takes no touches and is not read out. */
function Part({
  seen,
  rests,
  style,
  children,
}: {
  seen: Seen;
  rests: boolean;
  style: Styles;
  children: ReactNode;
}) {
  return (
    <Animated.View
      style={[style, seen]}
      pointerEvents={rests ? 'none' : 'box-none'}
      accessibilityElementsHidden={rests}
      importantForAccessibility={rests ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </Animated.View>
  );
}

/** Is hardly there while the name is written. */
function Quiet({
  typed,
  fades = 0.85,
  rests = false,
  style,
  children,
}: {
  typed: SharedValue<number>;
  fades?: number;
  /** Takes no touches. */
  rests?: boolean;
  style: Styles;
  children: ReactNode;
}) {
  const seen = useAnimatedStyle(() => ({ opacity: 1 - fades * typed.value }));
  return (
    <Part seen={seen} rests={rests} style={style}>
      {children}
    </Part>
  );
}

/** Over the photo, under the name, while it is written. */
function Shade({ typed }: { typed: SharedValue<number> }) {
  const seen = useAnimatedStyle(() => ({ opacity: UNDER_KEYS * typed.value }));
  return <Animated.View style={[StyleSheet.absoluteFill, styles.shade, seen]} pointerEvents="none" />;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  whole: { position: 'absolute', left: 0, right: 0 },
  shade: { backgroundColor: COLOR.black },
  black: { top: 0, backgroundColor: COLOR.black },
  // Lets the photo go out under the name.
  ground: {
    height: GROUND,
    experimental_backgroundImage:
      'linear-gradient(rgba(0,0,0,0) 0%, rgba(0,0,0,0.14) 25%, rgba(0,0,0,0.4) 52%, rgba(0,0,0,0.7) 80%, rgba(0,0,0,0.8) 100%)',
  },
  edge: { position: 'absolute', left: 0, bottom: 0, width: 24 },
  button: { position: 'absolute', left: MARGIN, right: MARGIN, height: BUTTON },
});
