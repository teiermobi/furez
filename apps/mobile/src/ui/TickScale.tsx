import type { RecipeSettings } from '@frs/domain';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { prepareTicks, tick as feel } from '../../modules/dial-touch';
import { DETENT, magnetic } from '../core/dial';
import { stepped, stepsOf, ticksOf, toIndex, toValue, type Range } from '../core/scale';
import { layOut, type Looks } from '../look/looks';
import { lookUniforms } from '../look/uniforms';
import { useStrings } from '../state/library';
import { IconButton } from './Press';
import { COLOR, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

const MOST_TICKS = 28;
/** So many looks along a scale are enough: the photo mixes what lies between two of them. */
const MOST_LOOKS = 40;
const TICK = 14;

/** What a scale changes: the recipe with a value of it, and the photo that shows it. */
export interface Preview {
  looks: Looks;
  variant: (value: number) => RecipeSettings;
  /** Every new tick on the way, for what says the value somewhere else. */
  onTurn: (value: number) => void;
}

/**
 * A value on ticks, as the camera draws its exposure. The finger moves the mark, the photo follows it without a step,
 * and the value is taken when the finger lifts. The signs beside it move it by one step.
 */
export function TickScale({
  range,
  value,
  onChange,
  label,
  say,
  caption = false,
  preview: { looks, variant, onTurn },
}: {
  range: Range;
  value: number;
  onChange: (value: number) => void;
  label: string;
  /** A value in words. */
  say: (value: number) => string;
  /** Shown where several scales stand under one row. */
  caption?: boolean;
  preview: Preview;
}) {
  const t = useStrings();
  const accent = useAccent();
  const steps = stepsOf(range);
  const index = toIndex(range, value);
  const stride = Math.ceil(steps / MOST_LOOKS);
  const [shown, setShown] = useState(value);
  const width = useSharedValue(1);
  const at = useSharedValue(index);
  const from = useSharedValue(0);
  const grabbedAt = useSharedValue(0);
  /** The row of looks this scale laid out. Once someone else changes the photo, the mark no longer moves it. */
  const mine = useSharedValue(-1);
  const held = useSharedValue(false);

  // Changed from elsewhere, by taking all changes back: the mark goes there, the photo has its own way.
  const own = useRef(index);
  useEffect(() => {
    if (own.current === index) return;
    own.current = index;
    setShown(value);
    at.value = withSpring(index, DETENT);
  }, [value, index, at]);

  /** The photo takes this scale: from now on it shows whatever the mark points to. */
  const grab = useCallback((): void => {
    prepareTicks();
    const row = Array.from({ length: Math.floor(steps / stride) + 1 }, (_, place) =>
      lookUniforms(variant(toValue(range, place * stride))),
    );
    scheduleOnUI(() => {
      'worklet';
      layOut(looks, row, at.value / stride);
      mine.value = looks.row.value;
    });
  }, [steps, stride, variant, range, looks, at, mine]);
  useAnimatedReaction(
    () => at.value,
    (now) => {
      if (mine.value === looks.row.value) looks.position.value = now / stride;
    },
    [looks, stride],
  );

  const turned = useCallback(
    (next: number) => {
      feel();
      setShown(toValue(range, next));
      onTurn(toValue(range, next));
    },
    [range, onTurn],
  );
  useAnimatedReaction(
    () => Math.round(at.value),
    (now, before) => {
      if (held.value && before !== null && now !== before) scheduleOnRN(turned, now);
    },
    [turned],
  );
  const take = useCallback(
    (next: number, dragged: boolean) => {
      setShown(toValue(range, next));
      if (next === own.current) return;
      own.current = next;
      // Under the finger every tick was felt already.
      if (!dragged) feel();
      onChange(toValue(range, next));
    },
    [onChange, range],
  );
  const settle = (next: number, dragged: boolean): void => {
    'worklet';
    at.value = withSpring(next, DETENT);
    scheduleOnRN(take, next, dragged);
  };
  const inside = (place: number): number => {
    'worklet';
    return Math.min(steps, Math.max(0, place));
  };

  const pan = usePanGesture({
    activeOffsetX: [-4, 4],
    failOffsetY: [-14, 14],
    onBegin: () => {
      'worklet';
      scheduleOnRN(grab);
    },
    onActivate: (event) => {
      'worklet';
      cancelAnimation(at);
      held.value = true;
      from.value = at.value;
      grabbedAt.value = event.translationX;
    },
    onUpdate: (event) => {
      'worklet';
      at.value = magnetic(
        inside(from.value + ((event.translationX - grabbedAt.value) / width.value) * steps),
      );
    },
    onDeactivate: () => {
      'worklet';
      held.value = false;
      settle(Math.round(at.value), true);
    },
  });
  const tap = useTapGesture({
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled) settle(Math.round(inside((event.x / width.value) * steps)), false);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const step = (by: 1 | -1): void => {
    const next = toIndex(range, stepped(range, value, by));
    if (next === index) return;
    grab();
    scheduleOnUI(settle, next, false);
  };
  const mark = useAnimatedStyle(() => ({ transform: [{ translateX: (at.value / steps) * width.value }] }));
  const ticks = useMemo(() => ticksOf(range, MOST_TICKS), [range]);
  const zero = range.min < 0 ? toIndex(range, 0) : undefined;

  return (
    <View style={styles.whole}>
      {caption && (
        <View style={styles.caption}>
          <Txt kind="small">{label}</Txt>
          <Txt kind="small" color={accent}>
            {say(shown)}
          </Txt>
        </View>
      )}
      <View
        style={styles.line}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: say(shown) }}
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
        <GestureDetector gesture={gesture}>
          <View
            style={styles.ticks}
            onLayout={({ nativeEvent }) => {
              width.value = Math.max(1, nativeEvent.layout.width);
            }}
          >
            {ticks.map((tick) => (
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
            <Animated.View style={[styles.here, { backgroundColor: accent }, mark]} />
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
  line: { height: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: MARGIN - 12 },
  ticks: { flex: 1, height: 64, marginHorizontal: 12 },
  tick: {
    position: 'absolute',
    top: '50%',
    width: 1,
    height: TICK,
    marginTop: -TICK / 2,
    marginLeft: -0.5,
    backgroundColor: COLOR.lineStrong,
  },
  here: {
    position: 'absolute',
    left: 0,
    top: '50%',
    width: 2.5,
    height: 32,
    marginTop: -16,
    marginLeft: -1.25,
  },
});
