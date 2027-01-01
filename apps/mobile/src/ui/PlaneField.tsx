import { useEffect, useRef } from 'react';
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
import { firmTick, prepareTicks, tick } from '../../modules/dial-touch';
import type { Plane } from '../core/controls';
import { useStrings } from '../state/library';
import { Press } from './Press';
import { COLOR, CORNER, TARGET, useAccent } from './theme';
import { Txt } from './Txt';

const POINT = 15;
/** Between the end of an axis and its name. */
const AIR = 8;
/** A name above and below, and its air. The button around it reaches a little into the field. */
const NAME = 42;
/** The names to the sides, and their air. */
const SIDE = 54;
/** From a name to the edge of the surface. */
const EDGE = 10;
/** Each side of the field has a breath of the colour it leads to: left, right, top, bottom. */
const BREATH = {
  shift: ['64,142,150', '186,62,50', '66,104,186', '200,160,58'],
  tint: ['74,112,176', '204,124,52', '84,146,84', '170,74,150'],
} as const;
const breath = (id: Plane['id']): string =>
  (['to right', 'to left', 'to bottom', 'to top'] as const)
    .map(
      (way, at) =>
        `linear-gradient(${way}, rgba(${BREATH[id][at] ?? ''},0.3) 0%, rgba(${BREATH[id][at] ?? ''},0) 46%)`,
    )
    .join(', ');
/** A finger goes at least so far for one step, however small the field is. */
const LEAST = 11;
const GLIDE_MS = 90;

/** Two values at once: a point on two crossing axes, each end with the colour it leads to. */
export function PlaneField({
  plane: { id, range, x, y },
  width,
  height,
  letters,
  onMove,
  onEnd,
}: {
  plane: Plane;
  width: number;
  height: number;
  letters: number;
  /** The point under the finger. */
  onMove: (x: number, y: number) => void;
  /** Where it stays. */
  onEnd: (x: number, y: number, shown: boolean) => void;
}) {
  const t = useStrings();
  const accent = useAccent();
  const steps = range.max;
  const reach = Math.min(height / 2 - NAME, width / 2 - SIDE - AIR);
  const step = reach / steps;
  const [left, right, top, bottom] = t.values.ends[id];

  const [atX, atY] = [useSharedValue(x), useSharedValue(y)];
  const [toX, toY] = [useSharedValue(x), useSharedValue(y)];
  const go = (nextX: number, nextY: number): void => {
    'worklet';
    const glide = { duration: GLIDE_MS, reduceMotion: ReduceMotion.Never };
    toX.value = nextX;
    toY.value = nextY;
    atX.value = withTiming(nextX, glide);
    atY.value = withTiming(nextY, glide);
  };
  useEffect(() => {
    go(x, y);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new value of the recipe moves the point
  }, [x, y]);

  const [fromX, fromY] = [useSharedValue(x), useSharedValue(y)];
  const inside = (value: number): number => {
    'worklet';
    // Never a zero with a sign.
    return Math.min(steps, Math.max(-steps, Math.round(value))) + 0;
  };
  const move = (nextX: number, nextY: number): void => {
    'worklet';
    if (nextX === toX.value && nextY === toY.value) return;
    const crosses = (nextX === 0 && toX.value !== 0) || (nextY === 0 && toY.value !== 0);
    go(nextX, nextY);
    scheduleOnRN(crosses ? firmTick : tick);
    scheduleOnRN(onMove, nextX, nextY);
  };
  // The point goes the way of the finger, wherever that is: so the hand does not cover it.
  const pan = usePanGesture({
    minDistance: 4,
    onBegin: () => {
      'worklet';
      fromX.value = toX.value;
      fromY.value = toY.value;
      scheduleOnRN(prepareTicks);
    },
    onUpdate: ({ translationX, translationY }) => {
      'worklet';
      const least = Math.max(LEAST, step);
      move(inside(fromX.value + translationX / least), inside(fromY.value - translationY / least));
    },
    onDeactivate: () => {
      'worklet';
      scheduleOnRN(onEnd, toX.value, toY.value, true);
    },
  });
  const tap = useTapGesture({
    maxDistance: 6,
    onActivate: (event) => {
      'worklet';
      const [nextX, nextY] = [(event.x - width / 2) / step, (height / 2 - event.y) / step];
      if (Math.abs(nextX) > steps + 1 || Math.abs(nextY) > steps + 1) return;
      move(inside(nextX), inside(nextY));
      scheduleOnRN(onEnd, toX.value, toY.value, true);
    },
  });
  const gesture = useCompetingGestures(pan, tap);
  const point = useAnimatedStyle(() => ({
    transform: [{ translateX: atX.value * step }, { translateY: -atY.value * step }],
  }));

  // Taps come faster than the recipe comes back.
  const now = useRef({ x, y });
  useEffect(() => {
    now.current = { x, y };
  }, [x, y]);
  const nudge = (byX: number, byY: number): void => {
    const next = { x: inside(now.current.x + byX), y: inside(now.current.y + byY) };
    if (next.x === now.current.x && next.y === now.current.y) return;
    now.current = next;
    tick();
    onEnd(next.x, next.y, false);
  };
  const end = (text: string, byX: number, byY: number, style: object) => (
    <Press
      accessibilityLabel={t.recipe.more(text)}
      onPress={() => {
        nudge(byX, byY);
      }}
      style={[styles.end, style]}
    >
      <Txt
        allowFontScaling={false}
        color={COLOR.plain}
        style={{ fontSize: 16 * letters, lineHeight: 21 * letters }}
      >
        {text}
      </Txt>
    </Press>
  );
  const [middle, centre] = [width / 2, height / 2];
  return (
    <View style={{ width, height }}>
      <View style={[styles.breath, { experimental_backgroundImage: breath(id) }]} pointerEvents="none" />
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={StyleSheet.absoluteFill}>
          <View
            style={[styles.line, { left: middle - reach, width: 2 * reach, top: centre - 0.5, height: 1 }]}
          />
          <View
            style={[styles.line, { left: middle - 0.5, width: 1, top: centre - reach, height: 2 * reach }]}
          />
          <Animated.View
            style={[
              styles.point,
              { left: middle - POINT / 2, top: centre - POINT / 2, backgroundColor: accent },
              point,
            ]}
          />
        </View>
      </GestureDetector>
      {end(left, -1, 0, {
        right: middle + reach + AIR,
        top: centre - TARGET / 2,
        minWidth: SIDE,
        alignItems: 'flex-end',
      })}
      {end(right, 1, 0, { left: middle + reach + AIR, top: centre - TARGET / 2, minWidth: SIDE })}
      {end(top, 0, 1, {
        left: middle - SIDE,
        width: 2 * SIDE,
        top: EDGE,
        justifyContent: 'flex-start',
        alignItems: 'center',
      })}
      {end(bottom, 0, -1, {
        left: middle - SIDE,
        width: 2 * SIDE,
        bottom: EDGE,
        justifyContent: 'flex-end',
        alignItems: 'center',
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  breath: {
    ...StyleSheet.absoluteFill,
    borderRadius: CORNER.bar,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  line: { position: 'absolute', backgroundColor: COLOR.dim, opacity: 0.5 },
  end: { position: 'absolute', height: TARGET, justifyContent: 'center' },
  point: { position: 'absolute', width: POINT, height: POINT, borderRadius: POINT / 2 },
});
