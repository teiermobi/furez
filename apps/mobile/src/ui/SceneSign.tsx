import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { nearness } from '../core/scenes';
import type { Stage } from '../look/stage';
import { useStrings } from '../state/library';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, ON_PHOTO } from './theme';
import { Txt } from './Txt';

const DOT = 5;
const FAINT = 0.5;
/** For the shadow around the words. */
const ROOM = 40;

/**
 * Which scene is seen: a row of dots, and its name for a moment. Both follow the finger. A hint takes the place of the
 * name, once.
 */
export function SceneSign({
  stage: { ids, centre, turn, told },
  plain,
  hint,
  always = false,
  below = false,
}: {
  stage: Stage;
  /** 1 while the photo is shown without the recipe. */
  plain?: SharedValue<number>;
  hint?: string | undefined;
  /** The dots stay. Otherwise they come and go with the name. */
  always?: boolean;
  /** The name stands under the dots. */
  below?: boolean;
}) {
  const t = useStrings();
  const dots = useAnimatedStyle(() => ({ opacity: always || hint !== undefined ? 1 : told.value }));
  const without = useAnimatedStyle(() => ({ opacity: plain?.value ?? 0 }));
  // A name that has something to say goes first.
  const hinting = useAnimatedStyle(() => ({ opacity: (1 - told.value) * (1 - (plain?.value ?? 0)) }));
  return (
    <View
      style={[styles.sign, below && styles.below]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.words}>
        {ids.map((id, index) => (
          <Name
            key={id}
            text={t.scenes[id]}
            index={index}
            count={ids.length}
            centre={centre}
            turn={turn}
            told={told}
            plain={plain}
          />
        ))}
        <Animated.View style={[styles.word, without]}>
          <Words text={t.recipe.without} />
        </Animated.View>
        {hint !== undefined && (
          <Animated.View
            entering={FadeIn.duration(FADE_MS)}
            exiting={FadeOut.duration(FADE_MS)}
            style={styles.word}
          >
            <Animated.View style={hinting}>
              <Words text={hint} />
            </Animated.View>
          </Animated.View>
        )}
      </View>
      <Animated.View style={[styles.dots, dots]}>
        {ids.map((id, index) => (
          <Dot key={id} index={index} count={ids.length} centre={centre} turn={turn} />
        ))}
      </Animated.View>
    </View>
  );
}

/** Small letters on a photo nobody has darkened: a wide shadow calms what is behind them, a close one gives them an edge. */
function Words({ text }: { text: string }) {
  return (
    <View>
      {[styles.wide, styles.close].map((shadow, layer) => (
        <Txt
          key={layer}
          color={COLOR.chalk}
          style={shadow}
          numberOfLines={1}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
        >
          {text}
        </Txt>
      ))}
    </View>
  );
}

interface Place {
  index: number;
  count: number;
  centre: SharedValue<number>;
  turn: SharedValue<number>;
}

function Name({
  text,
  index,
  count,
  centre,
  turn,
  told,
  plain,
}: Place & { text: string; told: SharedValue<number>; plain: SharedValue<number> | undefined }) {
  // One name is gone before the next one comes: two on top of each other nobody can read.
  const seen = useAnimatedStyle(() => ({
    opacity:
      told.value *
      Math.max(0, 2 * nearness(index, centre.value, turn.value, count) - 1) *
      (1 - (plain?.value ?? 0)),
  }));
  return (
    <Animated.View style={[styles.word, seen]}>
      <Words text={text} />
    </Animated.View>
  );
}

function Dot({ index, count, centre, turn }: Place) {
  const seen = useAnimatedStyle(() => ({
    opacity: FAINT + (1 - FAINT) * nearness(index, centre.value, turn.value, count),
  }));
  return <Animated.View style={[styles.dot, seen]} />;
}

const styles = StyleSheet.create({
  sign: { alignItems: 'center', gap: 12 },
  below: { flexDirection: 'column-reverse' },
  words: { height: 26, alignSelf: 'stretch' },
  word: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  // A shadow ends where its letters' box does: without room around them it would be cut to a dark plate.
  wide: {
    ...ON_PHOTO,
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowRadius: 24,
    position: 'absolute',
    margin: -ROOM,
    padding: ROOM,
  },
  close: {
    ...ON_PHOTO,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowRadius: 6,
    margin: -ROOM,
    padding: ROOM,
  },
  dots: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: COLOR.chalk,
    // The same help as for writing on a photo.
    shadowColor: COLOR.black,
    shadowOpacity: 0.8,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 0 },
  },
});
