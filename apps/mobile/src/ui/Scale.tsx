import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { Path } from 'react-native-svg';
import { firmTick, prepareTicks, tick } from '../../modules/dial-touch';
import { numberText, ticksOf, type Scaled } from '../core/controls';
import { shareOf, valueUnder } from '../core/scale';
import { useStrings } from '../state/library';
import { COLOR, useAccent } from './theme';
import { Txt } from './Txt';

/** The first and the last stop stand so far inside, for their numbers and for the finger. */
const INSET = 14;
/** The accent mark is taller than every stop. */
const MARK = 38;
const LENGTHS = [9, 18, 26] as const;
const NUMBER = 40;
/** So long the mark takes to the next stop. */
const GLIDE_MS = 90;
/** More ticks than one in so many ms are a rattle. */
const TICK_PAUSE = 45;

/** Every stop of a value at once. The mark is wherever the finger is, and nowhere else once it has gone. */
export function Scale({
  scaled,
  shown,
  width,
  height,
  letters,
  onMove,
  onEnd,
}: {
  scaled: Scaled;
  /** What is seen now: the value of the recipe, or the one under the finger. */
  shown: number;
  width: number;
  height: number;
  letters: number;
  onMove: (value: number) => void;
  /** The finger has gone, and this is what it leaves. */
  onEnd: (value: number) => void;
}) {
  const t = useStrings();
  const accent = useAccent();
  const { id, scale, zero } = scaled;
  const long = width - 2 * INSET;
  const place = useSharedValue(shareOf(scale, shown));
  useEffect(() => {
    place.value = withTiming(shareOf(scale, shown), { duration: GLIDE_MS, reduceMotion: ReduceMotion.Never });
  }, [place, scale, shown]);

  const under = useSharedValue(shown);
  const ticked = useSharedValue(0);
  const touch = (x: number, now: number): void => {
    'worklet';
    const value = valueUnder(scale, x - INSET, long);
    if (value === now) return;
    under.value = value;
    place.value = withTiming(shareOf(scale, value), { duration: GLIDE_MS, reduceMotion: ReduceMotion.Never });
    const time = Date.now();
    if (value === zero) scheduleOnRN(firmTick);
    else if (time - ticked.value >= TICK_PAUSE) scheduleOnRN(tick);
    ticked.value = time;
    scheduleOnRN(onMove, value);
  };
  const pan = usePanGesture({
    activeOffsetX: [-3, 3],
    failOffsetY: [-20, 20],
    onBegin: () => {
      'worklet';
      scheduleOnRN(prepareTicks);
    },
    onActivate: ({ x }) => {
      'worklet';
      under.value = shown;
      touch(x, shown);
    },
    onUpdate: ({ x }) => {
      'worklet';
      touch(x, under.value);
    },
    onDeactivate: () => {
      'worklet';
      scheduleOnRN(onEnd, under.value);
    },
  });
  const tap = useTapGesture({
    maxDistance: 8,
    onActivate: ({ x }) => {
      'worklet';
      under.value = shown;
      touch(x, shown);
      scheduleOnRN(onEnd, under.value);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const ticks = useMemo(() => ticksOf({ id, scale }), [id, scale]);
  const lines = useMemo(
    () =>
      LENGTHS.map((length, kind) =>
        ticks
          .filter((one) => one.length === kind)
          .map(({ value }) => `M${INSET + shareOf(scale, value) * long} ${(MARK - length) / 2}v${length}`)
          .join(''),
      ),
    [ticks, scale, long],
  );
  const mark = useAnimatedStyle(() => ({ transform: [{ translateX: INSET + place.value * long - 1.25 }] }));
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        style={{ width, height }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width={width} height={MARK} pointerEvents="none">
          {lines.map((d, kind) => (
            <Path key={kind} d={d} stroke={kind === 0 ? COLOR.lineStrong : COLOR.dim} strokeWidth={1} />
          ))}
        </Svg>
        {ticks
          .filter(({ named }) => named)
          .map(({ value }) => (
            <View
              key={value}
              style={[styles.number, { left: INSET + shareOf(scale, value) * long - NUMBER / 2 }]}
              pointerEvents="none"
            >
              <Txt
                allowFontScaling={false}
                style={{ color: COLOR.dim, fontSize: 13 * letters, lineHeight: 17 * letters }}
              >
                {id === 'kelvin' ? value / 1000 : numberText(id, value, t)}
              </Txt>
            </View>
          ))}
        <Animated.View style={[styles.mark, { backgroundColor: accent }, mark]} pointerEvents="none" />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  mark: { position: 'absolute', left: 0, top: 0, width: 2.5, height: MARK },
  number: { position: 'absolute', top: MARK + 5, width: NUMBER, alignItems: 'center' },
});
