import * as Haptics from 'expo-haptics';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { stepped, stepsOf, ticksOf, toIndex, toValue, type Range } from '../core/scale';
import { useStrings } from '../state/library';
import { IconButton } from './Press';
import { COLOR, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

const MOST_TICKS = 28;
const TICK = 14;

/** A value on ticks, as the camera draws its exposure. The finger sets it, the signs beside it move it by one step. */
export function TickScale({
  range,
  value,
  onChange,
  label,
  said,
  caption,
}: {
  range: Range;
  value: number;
  onChange: (value: number) => void;
  label: string;
  /** The value in words. */
  said: string;
  /** Shown where several scales stand under one row. */
  caption?: boolean;
}) {
  const t = useStrings();
  const accent = useAccent();
  const width = useSharedValue(0);
  const last = useSharedValue(0);
  const steps = stepsOf(range);
  const index = toIndex(range, value);

  const change = useCallback(
    (next: number) => {
      void Haptics.selectionAsync();
      onChange(next);
    },
    [onChange],
  );
  const pan = usePanGesture({
    activeOffsetX: [-4, 4],
    failOffsetY: [-14, 14],
    onActivate: () => {
      'worklet';
      last.value = index;
    },
    onUpdate: (event) => {
      'worklet';
      const next = Math.min(steps, Math.max(0, Math.round((event.x / Math.max(1, width.value)) * steps)));
      if (next === last.value) return;
      last.value = next;
      scheduleOnRN(change, toValue(range, next));
    },
  });
  const step = (by: 1 | -1): void => {
    const next = stepped(range, value, by);
    if (next !== value) change(next);
  };
  const zero = range.min < 0 ? toIndex(range, 0) : undefined;

  return (
    <View style={styles.whole}>
      {caption && (
        <View style={styles.caption}>
          <Txt kind="small">{label}</Txt>
          <Txt kind="small" color={accent}>
            {said}
          </Txt>
        </View>
      )}
      <View
        style={styles.line}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: said }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => {
          step(nativeEvent.actionName === 'increment' ? 1 : -1);
        }}
      >
        <IconButton
          icon="minus"
          size={20}
          color={COLOR.plain}
          label={t.recipe.less(label)}
          onPress={() => {
            step(-1);
          }}
        />
        <GestureDetector gesture={pan}>
          <View
            style={styles.ticks}
            onLayout={({ nativeEvent }) => {
              width.value = nativeEvent.layout.width;
            }}
          >
            {ticksOf(range, MOST_TICKS).map((tick) => (
              <View
                key={tick}
                style={[
                  styles.tick,
                  { left: `${(tick / steps) * 100}%` },
                  tick === zero && {
                    height: TICK + 6,
                    marginTop: -(TICK + 6) / 2,
                    backgroundColor: COLOR.dim,
                  },
                ]}
              />
            ))}
            <View style={[styles.here, { left: `${(index / steps) * 100}%`, backgroundColor: accent }]} />
          </View>
        </GestureDetector>
        <IconButton
          icon="plus"
          size={20}
          color={COLOR.plain}
          label={t.recipe.greater(label)}
          onPress={() => {
            step(1);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  whole: { paddingBottom: 14 },
  caption: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: MARGIN },
  line: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: MARGIN - 12 },
  ticks: { flex: 1, height: 52, marginHorizontal: 12 },
  tick: {
    position: 'absolute',
    top: '50%',
    width: 1,
    height: TICK,
    marginTop: -TICK / 2,
    marginLeft: -0.5,
    backgroundColor: COLOR.lineStrong,
  },
  here: { position: 'absolute', top: '50%', width: 2.5, height: 30, marginTop: -15, marginLeft: -1.25 },
});
