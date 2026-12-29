import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { nearness } from '../core/scenes';
import type { Stage } from '../look/stage';
import { useStrings } from '../state/library';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, ON_PHOTO } from './theme';
import { Txt } from './Txt';

const DOT = 5;
const FAINT = 0.45;

/**
 * Which scene is seen: a row of dots, and its name for a moment. Both follow the finger. A hint takes the place of the
 * name, once.
 */
export function SceneSign({
  stage: { ids, centre, turn, told },
  plain,
  hint,
  always = false,
}: {
  stage: Stage;
  /** 1 while the photo is shown without the recipe. */
  plain?: SharedValue<number>;
  hint?: string | undefined;
  /** The dots stay. Otherwise they come and go with the name. */
  always?: boolean;
}) {
  const t = useStrings();
  const dots = useAnimatedStyle(() => ({ opacity: always || hint !== undefined ? 1 : told.value }));
  const without = useAnimatedStyle(() => ({ opacity: plain?.value ?? 0 }));
  // A name that has something to say goes first.
  const hinting = useAnimatedStyle(() => ({ opacity: (1 - told.value) * (1 - (plain?.value ?? 0)) }));
  return (
    <View
      style={styles.sign}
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

function Words({ text }: { text: string }) {
  return (
    <Txt color={COLOR.chalk} style={ON_PHOTO} numberOfLines={1} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
      {text}
    </Txt>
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
  const seen = useAnimatedStyle(() => ({
    opacity: told.value * nearness(index, centre.value, turn.value, count) * (1 - (plain?.value ?? 0)),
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
  words: { height: 26, alignSelf: 'stretch' },
  word: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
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
