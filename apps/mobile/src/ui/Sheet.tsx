import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { useStrings } from '../state/library';
import { Press } from './Press';
import { COLOR, CORNER, FADE_MS, MARGIN } from './theme';
import { Txt } from './Txt';

export interface Choice {
  label: string;
  warn?: boolean;
  /** Nothing to do right now. It keeps its place, so that nobody has to look for it. */
  disabled?: boolean;
  run: () => void;
}

const SPRING = { mass: 1, stiffness: 260, damping: 32 };
/** Let go faster than this, or pulled further down than this part of its height, the sheet leaves. */
const FLING = 600;
const FAR = 0.35;
const VEIL = 0.62;

/** What else can be done here, over the page. It follows the finger down and is gone with a tap beside it. */
export function Sheet({
  open,
  onClose,
  choices,
}: {
  open: boolean;
  onClose: () => void;
  choices: readonly Choice[];
}) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const still = useReducedMotion();
  const [there, setThere] = useState(open);
  if (open && !there) setThere(true);
  /** 1 is open, 0 is gone; the finger moves it anywhere in between. */
  const shown = useSharedValue(0);
  const height = useSharedValue(window.height / 2);
  const from = useSharedValue(0);

  useEffect(() => {
    const to = open ? 1 : 0;
    const arrived = (finished?: boolean): void => {
      'worklet';
      if (finished && to === 0) scheduleOnRN(setThere, false);
    };
    shown.value = still
      ? withTiming(to, { duration: FADE_MS }, arrived)
      : withSpring(to, { ...SPRING, overshootClamping: to === 0 }, arrived);
  }, [open, still, shown]);

  const pan = usePanGesture({
    activeOffsetY: [-6, 6],
    onActivate: () => {
      'worklet';
      from.value = shown.value;
    },
    onUpdate: (event) => {
      'worklet';
      shown.value = Math.min(1, from.value - event.translationY / height.value);
    },
    onDeactivate: (event) => {
      'worklet';
      if (event.velocityY > FLING || shown.value < 1 - FAR) scheduleOnRN(onClose);
      else shown.value = withSpring(1, SPRING);
    },
  });
  const veil = useAnimatedStyle(() => ({ opacity: shown.value * VEIL }));
  const place = useAnimatedStyle(() => ({
    opacity: still ? shown.value : 1,
    transform: [{ translateY: still ? 0 : (1 - shown.value) * height.value }],
  }));

  if (!there) return null;
  const item = (label: string, color: string, run: () => void, disabled = false): ReactNode => (
    <Press
      key={label}
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={run}
      style={styles.item}
    >
      <Txt kind="row" color={color}>
        {label}
      </Txt>
    </Press>
  );
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.veil, veil]} />
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }, place]}
          onLayout={({ nativeEvent }) => {
            height.value = nativeEvent.layout.height;
          }}
        >
          {choices.map(({ label, warn, disabled, run }) =>
            item(
              label,
              warn ? COLOR.warn : COLOR.chalk,
              () => {
                onClose();
                run();
              },
              disabled,
            ),
          )}
          {item(t.common.cancel, COLOR.dim, onClose)}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  veil: { backgroundColor: COLOR.black },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLOR.raised,
    paddingTop: 16,
    borderTopLeftRadius: CORNER.sheet,
    borderTopRightRadius: CORNER.sheet,
    borderCurve: 'continuous',
  },
  item: { minHeight: 56, justifyContent: 'center', paddingHorizontal: MARGIN },
});
