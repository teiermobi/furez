import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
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
import { CARD_MARGIN, photoTop } from './layout';
import { Press } from './Press';
import { SceneSign } from './SceneSign';
import { COLOR, CORNER, LARGEST_DIAL_TEXT, TARGET, useAccent } from './theme';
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
 * is the person's own. The photo lies on the page as on the first one, round and with nothing written on it that stays.
 */
export function ScenePhoto({
  looks,
  size,
  stage,
  head,
  seen,
  typed,
  listens,
  label,
  onTap,
}: {
  looks: Looks;
  size: Size;
  stage: Stage;
  /** Where the line with the signs begins; the dots of the scenes stand in it, and the photo begins under it. */
  head: number;
  /** Where the photo ends on the page: `size` is how tall it is at most. */
  seen: SharedValue<number>;
  /** 1 while the name is written: then the photo and the signs step back. */
  typed: SharedValue<number>;
  listens: boolean;
  label: string;
  /** A tap on nothing in particular. */
  onTap: () => void;
}) {
  const t = useStrings();
  const step = useSceneStep(stage);
  const own = useApp((state) => state.preferences.ownPhoto !== null);
  const swipeKnown = useApp((state) => state.preferences.hinted.includes('swipe'));
  const swipe = useHint('swipe', true);
  const place = stage.ids.indexOf('own');
  const here = stage.at === place;
  const hold = useHint('hold', swipeKnown && (own || !here));
  const plain = useSharedValue(0);

  const quiet = useAnimatedStyle(() => ({ opacity: 1 - typed.value }));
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
  const page = size.width + 2 * CARD_MARGIN;
  const dots = useDotsTap(stage, page, { from: head, to: head + TARGET }, onTap);
  const gesture = useCompetingGestures(pan, press, dots);

  // Two round frames on top of each other: one stays where the photo begins, the other goes up to where it ends. So every
  // corner is round at any height, and nothing has to be measured again while it moves.
  const top = photoTop(head);
  const end = top + size.height;
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: seen.value - end }] }));
  // Where less of it is seen the photo goes up a little, so that what matters stays in the middle.
  const back = useAnimatedStyle(() => ({ transform: [{ translateY: (end - seen.value) * (1 - UP) }] }));
  const shade = useAnimatedStyle(() => ({ opacity: UNDER_KEYS * typed.value }));
  const scene = stage.ids[stage.at];
  return (
    <GestureDetector gesture={gesture}>
      <View style={{ width: page, height: end }} collapsable={false}>
        <View
          style={[styles.card, size, { top }]}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ text: scene && t.scenes[scene] }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            step(actionName === 'increment' ? 1 : -1);
          }}
        >
          <Animated.View style={[styles.round, size, lifted]}>
            <Animated.View style={back}>
              <LookPhoto looks={looks} size={size} stage={stage} plain={plain} />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, styles.shade, shade]} pointerEvents="none" />
          </Animated.View>
        </View>
        {!own && place >= 0 && (
          <Empty
            stage={stage}
            index={place}
            here={here}
            top={top}
            seen={seen}
            onPress={() => void chooseOwn(t)}
          />
        )}
        <Animated.View style={[styles.sign, { top: head + DOTS }, quiet]} pointerEvents="none">
          <SceneSign
            stage={stage}
            plain={plain}
            hint={swipe.shown ? t.recipe.swipe : hold.shown ? t.recipe.hold : undefined}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** The place for a photo nobody has chosen yet. It shines through like every other scene. */
function Empty({
  stage: { ids, centre, turn },
  index,
  here,
  top,
  seen: end,
  onPress,
}: {
  stage: Stage;
  index: number;
  here: boolean;
  top: number;
  seen: SharedValue<number>;
  onPress: () => void;
}) {
  const t = useStrings();
  const accent = useAccent();
  const count = ids.length;
  const room = useAnimatedStyle(() => ({ height: end.value - top }));
  const seen = useAnimatedStyle(() => ({ opacity: nearness(index, centre.value, turn.value, count) }));
  return (
    <Animated.View
      style={[styles.card, styles.empty, { top }, seen, room]}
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
/** How far the photo steps back while the name is written. */
const UNDER_KEYS = 0.55;
/** This part of what is not seen is missing above, the rest below. */
const UP = 0.45;

const styles = StyleSheet.create({
  round: { overflow: 'hidden', borderRadius: CORNER.photo, borderCurve: 'continuous' },
  card: {
    position: 'absolute',
    left: CARD_MARGIN,
    right: CARD_MARGIN,
    overflow: 'hidden',
    borderRadius: CORNER.photo,
    borderCurve: 'continuous',
  },
  shade: { backgroundColor: COLOR.black },
  sign: { position: 'absolute', left: 0, right: 0 },
  empty: { backgroundColor: COLOR.raised },
  choose: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
});
