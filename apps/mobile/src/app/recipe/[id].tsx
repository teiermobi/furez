import { normalizeSettings, sameSettings, type Recipe, type RecipeSettings } from '@frs/domain';
import { File, Paths } from 'expo-file-system';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { fadeToLook, useLooks } from '../../look/looks';
import { useStage } from '../../look/stage';
import { carry } from '../../state/camera';
import {
  add,
  keep,
  learn,
  library,
  recipeOf,
  remove,
  tell,
  useApp,
  useRecipe,
  useStrings,
} from '../../state/library';
import { Head, HeadIcon, useEdges } from '../../ui/Head';
import { Instrument } from '../../ui/Instrument';
import { BUTTON, recipeLayout } from '../../ui/layout';
import { Button } from '../../ui/Press';
import { chooseOwn, ScenePhoto } from '../../ui/ScenePhoto';
import { goBack } from '../../ui/Screen';
import { Sheet } from '../../ui/Sheet';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, MARGIN } from '../../ui/theme';
import { Title, type TitleInstance } from '../../ui/Title';

/** The type under which iOS knows a recipe file (app.config.ts). */
const RECIPE_TYPE = 'io.github.teiermobi.furez.recipe';
/** How often the band shows that it can be pulled, as long as nobody has done it. */
const INVITES = ['invited', 'invited-2', 'invited-3'] as const;
const INVITED_MS = 2600;
/** How far everything else steps back while a value turns, and while the name is written. */
const STEPS_BACK = 0.6;
const UNDER_KEYS = 0.55;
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
 * A recipe: its photo, its name, and one instrument to look at it and to change it. Every change is kept at once, so
 * nothing can get lost and nothing has to be finished; the way back is a sign beside the menu.
 */
function Editor({ recipe }: { recipe: Recipe }) {
  const t = useStrings();
  const window = useWindowDimensions();
  const { head, foot } = useEdges(true);
  const grown = Math.min(LARGEST_DIAL_TEXT, window.fontScale);
  const layout = useMemo(
    () => recipeLayout({ width: window.width, height: window.height }, foot, grown),
    [window.width, window.height, foot, grown],
  );
  const [before] = useState<State>(recipe);
  /** Nobody has seen it yet: it begins with its name. */
  const [fresh] = useState(() => useApp.getState().draft?.id === recipe.id);
  const [steps, setSteps] = useState<readonly State[]>([]);
  const [writing, setWriting] = useState(false);
  const [sheet, setSheet] = useState(false);
  const title = useRef<TitleInstance>(null);
  const stage = useStage(true);
  /** 1 while a value turns, and while the name is written. */
  const busy = useSharedValue(0);
  const typed = useSharedValue(0);

  const { settings, name } = recipe;
  const changed = !same(before, recipe);
  const looks = useLooks([settings], 0);
  // The instrument has moved the photo already when it hands over a value. Everything else fades over.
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
  const remember = useCallback((): void => {
    const { name: old, settings: was } = now.current;
    setSteps((all) => [...all, { name: old, settings: was }]);
  }, []);
  const set = useCallback(
    (next: RecipeSettings, shown: boolean): void => {
      const tidy = normalizeSettings(next);
      if (shown) developed.current = tidy;
      remember();
      put({ settings: tidy });
    },
    [put, remember],
  );
  const undo = (): void => {
    const last = steps.at(-1);
    if (!last) return;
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

  const [invite] = useState(() => {
    const { hinted } = useApp.getState().preferences;
    return hinted.includes('turned') ? undefined : INVITES.find((one) => !hinted.includes(one));
  });
  useEffect(() => {
    if (!invite) return;
    const seen = setTimeout(() => {
      learn(invite);
    }, INVITED_MS);
    return () => {
      clearTimeout(seen);
    };
  }, [invite]);
  const turned = useCallback(() => {
    learn('turned');
  }, []);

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
    <View style={styles.page}>
      <ScenePhoto
        looks={looks}
        size={layout.photo}
        stage={stage}
        top={head}
        busy={busy}
        typed={typed}
        listens={!writing}
        label={t.recipe.preview(name)}
      >
        <Shade typed={typed} />
        {writing && <Pressable accessible={false} onPress={endWriting} style={StyleSheet.absoluteFill} />}
        <Title
          ref={title}
          name={name}
          fresh={fresh}
          top={layout.title}
          size={layout.instrument}
          busy={busy}
          onWrite={write}
          onBegin={remember}
          onName={(next) => {
            put({ name: next });
          }}
        />
      </ScenePhoto>

      <Quiet busy={busy} typed={typed} fades={HEAD_UNDER_KEYS} style={[styles.whole, { top: 0 }]}>
        <Head
          left={<HeadIcon icon="back" label={t.common.back} onPress={goBack} />}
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

      <Quiet typed={typed} rests={writing} style={[styles.whole, { top: layout.top }]}>
        <Instrument
          settings={settings}
          looks={looks}
          size={layout.instrument}
          busy={busy}
          invite={invite !== undefined && !fresh}
          onTurned={turned}
          onSet={set}
        />
      </Quiet>

      <Quiet busy={busy} typed={typed} rests={writing} style={[styles.button, { top: layout.button }]}>
        <Button label={t.recipe.toCamera} onPress={() => void toCamera()} />
      </Quiet>

      {writing && (
        <Pressable
          accessible={false}
          onPress={endWriting}
          style={[styles.whole, { top: layout.top, bottom: 0 }]}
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

/** Steps back while a value turns, and is hardly there while the name is written. */
function Quiet({
  busy,
  typed,
  fades = 0.85,
  rests = false,
  style,
  children,
}: {
  busy?: SharedValue<number>;
  typed: SharedValue<number>;
  /** How far while the name is written. */
  fades?: number;
  /** Takes no touches. */
  rests?: boolean;
  style: object;
  children: React.ReactNode;
}) {
  const seen = useAnimatedStyle(() => ({
    opacity: (1 - STEPS_BACK * (busy?.value ?? 0)) * (1 - fades * typed.value),
  }));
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

/** Over the photo, under the name, while it is written. */
function Shade({ typed }: { typed: SharedValue<number> }) {
  const seen = useAnimatedStyle(() => ({ opacity: UNDER_KEYS * typed.value }));
  return <Animated.View style={[StyleSheet.absoluteFill, styles.shade, seen]} pointerEvents="none" />;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  whole: { position: 'absolute', left: 0, right: 0 },
  shade: { backgroundColor: COLOR.black },
  button: { position: 'absolute', left: MARGIN, right: MARGIN, height: BUTTON },
});
