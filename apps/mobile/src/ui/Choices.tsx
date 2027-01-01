import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { tick } from '../../modules/dial-touch';
import type { Choice } from '../core/controls';
import { fitting } from './layout';
import { Press } from './Press';
import { Surface } from './Surface';
import { COLOR, useAccent } from './theme';
import { Txt } from './Txt';

/** From the edge of the surface to the pill, and from the edge of the pill to its word. */
const SIDE = 7;
const INDENT = 15;
/** Between two pills that touch. */
const BETWEEN = 4;
const ROUND = 20;
const GLIDE_MS = 240;

/**
 * Every word a setting knows. The chosen one lies in a pill, as the place in the system's bar does, and the pill glides to
 * the next. The page stays: the photo shows what a word does.
 */
export function Choices({
  columns,
  chosen,
  width,
  air,
  row,
  letters,
  onChoose,
}: {
  columns: readonly (readonly Choice[])[];
  chosen: number;
  /** Of the surface. */
  width: number;
  /** Above the first word and below the last one. */
  air: number;
  row: number;
  letters: number;
  onChoose: (choice: number) => void;
}) {
  const accent = useAccent();
  const column = (width - 2 * SIDE) / columns.length;
  // One size for all of them, so that none seems to matter less.
  const longest = columns.flat().reduce((most, { word }) => (word.length > most.length ? word : most), '');
  const fontSize = fitting(
    longest,
    column - INDENT - 6,
    (row < 38 ? 18 : row < 42 ? 19 : 20.5) * letters,
    13,
  );

  const at = columns.findIndex((words) => words.some(({ choice }) => choice === chosen));
  const down = columns[at]?.findIndex(({ choice }) => choice === chosen) ?? -1;
  const [toX, toY] = [Math.max(0, at) * column, Math.max(0, down) * row];
  const [x, y] = [useSharedValue(toX), useSharedValue(toY)];
  useEffect(() => {
    const glide = { duration: GLIDE_MS, easing: Easing.out(Easing.cubic) };
    x.value = withTiming(toX, glide);
    y.value = withTiming(toY, glide);
  }, [x, y, toX, toY]);
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }] }));
  return (
    <Surface style={{ paddingVertical: air, paddingHorizontal: SIDE - StyleSheet.hairlineWidth }}>
      <View style={styles.columns} accessibilityRole="radiogroup">
        {down >= 0 && (
          <Animated.View
            style={[styles.pill, { width: column, height: row - BETWEEN }, pill]}
            pointerEvents="none"
          />
        )}
        {columns.map((words, index) => (
          <View key={index} style={{ width: column }}>
            {words.map(({ choice, word }) => {
              const on = choice === chosen;
              return (
                <Press
                  key={choice}
                  accessibilityRole="radio"
                  accessibilityLabel={word}
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    if (on) return;
                    tick();
                    onChoose(choice);
                  }}
                  style={[styles.word, { height: row }]}
                >
                  <Txt
                    allowFontScaling={false}
                    numberOfLines={1}
                    color={on ? accent : COLOR.chalk}
                    style={{ fontSize }}
                  >
                    {word}
                  </Txt>
                </Press>
              );
            })}
          </View>
        ))}
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row' },
  word: { justifyContent: 'center', paddingLeft: INDENT },
  pill: {
    position: 'absolute',
    left: 0,
    top: BETWEEN / 2,
    borderRadius: ROUND,
    borderCurve: 'continuous',
    backgroundColor: COLOR.pill,
  },
});
