import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, useCompetingGestures, useLongPressGesture } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { nearness } from '../core/scenes';
import type { Strings } from '../i18n/strings';
import { LookPhoto } from '../look/LookPhoto';
import type { Looks } from '../look/looks';
import type { Size } from '../look/photos';
import { useDotsTap, useSceneStep, useSceneSwipe, type Stage } from '../look/stage';
import { ownPhoto, tell, useApp, useStrings } from '../state/library';
import { Icon } from './Icon';
import { Press } from './Press';
import { SceneSign } from './SceneSign';
import { COLOR, LARGEST_DIAL_TEXT, TARGET, useAccent } from './theme';
import { Txt } from './Txt';
import { useHint } from './useHint';

/** Enough for every phone, and quick to draw. */
const OWN_PHOTO_WIDTH = 2400;
const HOLD_MS = 260;
const PLAIN_MS = 200;

/** The person's own photo to look at recipes on. It never leaves the phone. */
export async function chooseOwn(t: Strings): Promise<void> {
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
}

/**
 * What a recipe does: sideways on another scene, and as long as a finger rests on it, without the recipe. The last scene
 * is the person's own. The photo runs up behind the time and goes out in the black of the page; what lies on it comes
 * as children.
 */
export function ScenePhoto({
  looks,
  size,
  stage,
  top,
  busy,
  typed,
  listens,
  label,
  children,
}: {
  looks: Looks;
  size: Size;
  stage: Stage;
  /** Where the line with the signs begins; the dots of the scenes stand in it. */
  top: number;
  /** 1 while a value turns, and while the name is written: then the signs step back. */
  busy: SharedValue<number>;
  typed: SharedValue<number>;
  listens: boolean;
  label: string;
  children?: ReactNode;
}) {
  const t = useStrings();
  const step = useSceneStep(stage);
  const own = useApp((state) => state.preferences.ownPhoto !== null);
  const swipeKnown = useApp((state) => state.preferences.hinted.includes('swipe'));
  const turnKnown = useApp((state) => state.preferences.hinted.includes('turned'));
  // One thing after the other: first the instrument, then what the photo can do.
  const swipe = useHint('swipe', turnKnown);
  const last = stage.ids.length - 1;
  const here = stage.at === last;
  const hold = useHint('hold', swipeKnown && (own || !here));
  const plain = useSharedValue(0);

  const quiet = useAnimatedStyle(() => ({ opacity: (1 - 0.6 * busy.value) * (1 - typed.value) }));
  const pan = useSceneSwipe(stage, size.width, swipe.done, listens);
  const press = useLongPressGesture({
    enabled: listens,
    minDuration: HOLD_MS,
    maxDistance: 10,
    onActivate: () => {
      'worklet';
      plain.value = withTiming(1, { duration: PLAIN_MS, reduceMotion: ReduceMotion.Never });
      scheduleOnRN(hold.done);
    },
    onFinalize: () => {
      'worklet';
      if (plain.value > 0)
        plain.value = withTiming(0, { duration: PLAIN_MS, reduceMotion: ReduceMotion.Never });
    },
  });
  const dots = useDotsTap(stage, size.width, { from: top, to: top + TARGET });
  const gesture = useCompetingGestures(pan, press, dots);

  const scene = stage.ids[stage.at];
  return (
    <GestureDetector gesture={gesture}>
      <View style={size} collapsable={false}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ text: scene && t.scenes[scene] }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            step(actionName === 'increment' ? 1 : -1);
          }}
        >
          <LookPhoto looks={looks} size={size} stage={stage} plain={plain} />
        </View>
        {!own && <Empty stage={stage} index={last} here={here} onPress={() => void chooseOwn(t)} />}
        <View style={[styles.veil, styles.sky, { height: top + 2 * TARGET }]} pointerEvents="none" />
        <View style={[styles.veil, styles.ground]} pointerEvents="none" />
        <Animated.View style={[styles.sign, { top: top + DOTS }, quiet]} pointerEvents="none">
          <SceneSign
            always
            below
            stage={stage}
            plain={plain}
            hint={swipe.shown ? t.recipe.swipe : hold.shown ? t.recipe.hold : undefined}
          />
        </Animated.View>
        {children}
      </View>
    </GestureDetector>
  );
}

/** The place for a photo nobody has chosen yet. It shines through like every other scene. */
function Empty({
  stage: { ids, centre, turn },
  index,
  here,
  onPress,
}: {
  stage: Stage;
  index: number;
  here: boolean;
  onPress: () => void;
}) {
  const t = useStrings();
  const accent = useAccent();
  const count = ids.length;
  const seen = useAnimatedStyle(() => ({ opacity: nearness(index, centre.value, turn.value, count) }));
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.empty, seen]}
      pointerEvents={here ? 'auto' : 'none'}
      accessibilityElementsHidden={!here}
      importantForAccessibility={here ? 'auto' : 'no-hide-descendants'}
    >
      <Press accessibilityLabel={t.recipe.chooseOwn} onPress={onPress} style={styles.choose}>
        <Icon name="pictures" size={40} color={accent} line={1.6} />
        <Txt kind="row" maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
          {t.recipe.chooseOwn}
        </Txt>
      </Press>
    </Animated.View>
  );
}

/** The dots stand in the middle of the line with the signs. */
const DOTS = TARGET / 2 - 4.5;

const styles = StyleSheet.create({
  sign: { position: 'absolute', left: 0, right: 0 },
  veil: { position: 'absolute', left: 0, right: 0 },
  // Signs and the time stay readable on a bright sky.
  sky: { top: 0, experimental_backgroundImage: 'linear-gradient(rgba(0,0,0,0.42), rgba(0,0,0,0))' },
  ground: {
    top: '52%',
    bottom: -1,
    experimental_backgroundImage:
      'linear-gradient(rgba(0,0,0,0) 0%, rgba(0,0,0,0.16) 25%, rgba(0,0,0,0.5) 52%, rgba(0,0,0,0.85) 78%, #000 100%)',
  },
  empty: { paddingBottom: 2 * TARGET, backgroundColor: COLOR.raised },
  choose: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
});
