import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import type { PlaneId } from '../core/instrument';
import { useStrings } from '../state/library';
import { COLOR, useAccent } from './theme';
import { Txt } from './Txt';

const POINT = 13;
/** A name and the air between it and the end of its axis: no value ever comes near it. */
const NAME = 20;
const AIR = 12;
const AIR_ABOVE = 6;
const SIDE = 80;

/** The length of half an axis in a field so high. */
export const reachOf = (height: number): number => height / 2 - NAME - AIR_ABOVE;

/** Two values at once: a point on two crossing axes, each end with the colour it leads to. */
export const PlaneField = memo(function PlaneField({
  id,
  restX,
  restY,
  owner,
  x,
  y,
  steps,
  width,
  height,
  letters,
}: {
  id: PlaneId;
  /** The value of the recipe, in steps. */
  restX: number;
  restY: number;
  /** The setting under the finger, and where its point is. */
  owner: SharedValue<string>;
  x: SharedValue<number>;
  y: SharedValue<number>;
  /** So many steps lead from the middle to an end. */
  steps: number;
  width: number;
  height: number;
  letters: number;
}) {
  const t = useStrings();
  const accent = useAccent();
  const reach = reachOf(height);
  const [left, right, top, bottom] = t.values.ends[id];
  const point = useAnimatedStyle(() => {
    const [left, up] = owner.value === id ? [x.value, y.value] : [restX, restY];
    return { transform: [{ translateX: (left * reach) / steps }, { translateY: (-up * reach) / steps }] };
  });
  const name = (text: string, style: object) => (
    <View style={[styles.name, style]}>
      <Txt allowFontScaling={false} style={{ fontSize: 15 * letters, lineHeight: NAME }}>
        {text}
      </Txt>
    </View>
  );
  const [middle, centre] = [width / 2, height / 2];
  return (
    <View style={{ width, height }}>
      <View style={[styles.line, { left: middle - reach, width: 2 * reach, top: centre - 0.5, height: 1 }]} />
      <View style={[styles.line, { left: middle - 0.5, width: 1, top: centre - reach, height: 2 * reach }]} />
      {name(left, {
        width: SIDE,
        left: middle - reach - AIR - SIDE,
        top: centre - NAME / 2,
        alignItems: 'flex-end',
      })}
      {name(right, {
        width: SIDE,
        left: middle + reach + AIR,
        top: centre - NAME / 2,
        alignItems: 'flex-start',
      })}
      {name(top, { width: 2 * SIDE, left: middle - SIDE, top: 0 })}
      {name(bottom, { width: 2 * SIDE, left: middle - SIDE, top: height - NAME })}
      <Animated.View
        style={[
          styles.point,
          { left: middle - POINT / 2, top: centre - POINT / 2, backgroundColor: accent },
          point,
        ]}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  line: { position: 'absolute', backgroundColor: COLOR.lineStrong },
  name: { position: 'absolute', height: NAME, alignItems: 'center' },
  point: { position: 'absolute', width: POINT, height: POINT, borderRadius: POINT / 2 },
});
