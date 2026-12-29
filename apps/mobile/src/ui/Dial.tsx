import * as Haptics from 'expo-haptics';
import { useCallback, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { clampIndex, nameAt, offsetAt, pulled, restingIndex, turningTime } from '../core/dial';
import { Mark } from './Press';
import { COLOR, FONT, LARGEST_DIAL_TEXT, MARGIN, ON_PHOTO, useAccent } from './theme';

export interface DialName {
  key: string;
  name: string;
  /** Stands before the name in the accent: the slot of the camera. */
  prefix?: string | undefined;
  /** A small line under the name the dial rests on. */
  detail?: string | undefined;
}

/** Points from one name to the next, and the extra room around the one at the mark. */
const SPACING = 60;
const ROOM = 18;
const SMALL = 0.68;
const NAME_SIZE = 34;
const SMALLEST_NAME = 23;
/** A name this long still fits at full size. */
const FULL_SIZE_LETTERS = 17;
/** Names beyond this distance are out of sight. */
const SIGHT = 4;
/** The mark stands this far in front of the names. */
const MARK_ROOM = 16;

/**
 * The film dial of the camera interface: the names turn behind a mark that stays. Dragging turns it, a flick lets it
 * run on, a tap on another name turns there, a tap on the name at the mark opens it.
 */
export function Dial({
  names,
  position,
  onRest,
  onOpen,
  label,
  hint,
  style,
}: {
  names: readonly DialName[];
  position: SharedValue<number>;
  onRest: (index: number) => void;
  onOpen: (index: number) => void;
  label: string;
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const count = names.length;
  const [nearest, setNearest] = useState(() => Math.round(position.value));
  const height = useSharedValue(0);
  const grabbed = useSharedValue(0);

  const tick = useCallback((index: number) => {
    setNearest(index);
    void Haptics.selectionAsync();
  }, []);
  useAnimatedReaction(
    () => clampIndex(Math.round(position.value), count),
    (now, before) => {
      if (before !== null && now !== before) scheduleOnRN(tick, now);
    },
    [count, tick],
  );

  const turnTo = (index: number): void => {
    'worklet';
    const way = index - position.value;
    position.value = withTiming(index, { duration: turningTime(way), easing: Easing.out(Easing.cubic) });
    scheduleOnRN(onRest, index);
  };

  const pan = usePanGesture({
    activeOffsetY: [-5, 5],
    onActivate: () => {
      'worklet';
      grabbed.value = position.value;
    },
    onUpdate: (event) => {
      'worklet';
      position.value = pulled(grabbed.value - event.translationY / SPACING, count);
    },
    onDeactivate: (event) => {
      'worklet';
      turnTo(restingIndex(position.value, -event.velocityY / SPACING, count));
    },
  });
  const tap = useTapGesture({
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled) return;
      const away = Math.round((event.y - height.value / 2) / (SPACING + ROOM / 2));
      const here = clampIndex(Math.round(position.value), count);
      if (away === 0) scheduleOnRN(onOpen, here);
      else if (Math.abs(away) <= SIGHT && here + away >= 0 && here + away < count) turnTo(here + away);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const at = clampIndex(nearest, count);
  const step = (by: number): void => {
    const next = clampIndex(at + by, count);
    if (next === at) return;
    position.value = next;
    setNearest(next);
    onRest(next);
  };
  const said = names[at];

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={[styles.dial, style]}
        onLayout={({ nativeEvent }) => {
          height.value = nativeEvent.layout.height;
        }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityValue={{ text: [said?.prefix, said?.name, said?.detail].filter(Boolean).join(', ') }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          if (actionName === 'increment') step(1);
          else if (actionName === 'decrement') step(-1);
          else onOpen(at);
        }}
      >
        <View style={styles.mark}>
          <Mark height={32} />
        </View>
        {names.map((name, index) =>
          Math.abs(index - at) <= SIGHT ? (
            <Name key={name.key} name={name} index={index} position={position} />
          ) : null,
        )}
      </View>
    </GestureDetector>
  );
}

function Name({ name, index, position }: { name: DialName; index: number; position: SharedValue<number> }) {
  const accent = useAccent();
  const place = useAnimatedStyle(() => {
    const away = index - position.value;
    const { scale, opacity } = nameAt(away, SMALL);
    return { opacity, transform: [{ translateY: offsetAt(away, SPACING, ROOM) }, { scale }] };
  });
  const prefix = useAnimatedStyle(() => ({
    color: interpolateColor(Math.min(1, Math.abs(index - position.value) * 2), [0, 1], [accent, COLOR.chalk]),
  }));
  const detail = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - Math.abs(index - position.value) * 3) }));

  const letters = name.name.length + (name.prefix === undefined ? 0 : name.prefix.length + 1);
  const fontSize = Math.max(SMALLEST_NAME, Math.min(NAME_SIZE, (NAME_SIZE * FULL_SIZE_LETTERS) / letters));
  return (
    <Animated.View style={[styles.name, place]} pointerEvents="none">
      <View style={styles.words}>
        {name.prefix !== undefined && (
          <Animated.Text
            style={[styles.text, { fontSize }, prefix]}
            maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
          >
            {`${name.prefix}  `}
          </Animated.Text>
        )}
        <Animated.Text
          numberOfLines={1}
          style={[styles.text, styles.shrink, { fontSize }]}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
        >
          {name.name}
        </Animated.Text>
      </View>
      {name.detail !== undefined && (
        <Animated.Text
          numberOfLines={1}
          style={[styles.detail, detail]}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
        >
          {name.detail}
        </Animated.Text>
      )}
    </Animated.View>
  );
}

const LINE = 48;
const styles = StyleSheet.create({
  dial: { overflow: 'hidden' },
  mark: { position: 'absolute', left: MARGIN - 3, top: '50%', marginTop: -16 },
  name: {
    position: 'absolute',
    left: MARGIN + MARK_ROOM - 3,
    right: MARGIN,
    top: '50%',
    marginTop: -LINE / 2,
    height: LINE,
    transformOrigin: 'left center',
  },
  words: { height: LINE, flexDirection: 'row', alignItems: 'center' },
  text: { ...ON_PHOTO, fontFamily: FONT.regular, color: COLOR.chalk, letterSpacing: -0.4 },
  shrink: { flexShrink: 1 },
  detail: {
    ...ON_PHOTO,
    position: 'absolute',
    top: LINE - 5,
    fontFamily: FONT.regular,
    fontSize: 16,
    color: COLOR.chalk,
  },
});
