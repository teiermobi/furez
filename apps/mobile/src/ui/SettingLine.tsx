import { memo, useEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import type { Control } from '../core/instrument';
import { lineLetters, type InstrumentSize } from './layout';
import { useLive } from './live';
import { COLOR, FADE_MS, FONT, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

/** Settings that come and go move the others to their new places: every one of them, and the wheel, in the same way. */
export const MAKE_ROOM = { duration: FADE_MS, easing: Easing.inOut(Easing.quad) } as const;
/** Names begin so far beside the mark, as on the film dial. */
const INDENT = 13;
const TOUCHED = 0.82;
const UNTOUCHED = 0.44;
const STEPS_BACK = 0.6;

/** The place of a setting among the others. When some come or go above it, it moves there. */
function useSeat(index: number): SharedValue<number> {
  const seat = useSharedValue(index);
  useEffect(() => {
    seat.value = withTiming(index, MAKE_ROOM);
  }, [index, seat]);
  return seat;
}

/** Where the value of a setting is drawn. It is seen while its setting stands at the mark. */
export function Seat({
  index,
  at,
  style,
  children,
}: {
  index: number;
  at: SharedValue<number>;
  style: ViewStyle;
  children: ReactNode;
}) {
  const seat = useSeat(index);
  const seen = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - 2.4 * Math.abs(seat.value - at.value)),
  }));
  return <Animated.View style={[styles.seat, style, seen]}>{children}</Animated.View>;
}

interface LineProps {
  label: string;
  value: string;
  touched: boolean;
  kind: Control['kind'];
  index: number;
  chosen: boolean;
  at: SharedValue<number>;
  alone: SharedValue<number>;
  lift: SharedValue<number>;
  busy: SharedValue<number>;
  size: InstrumentSize;
  width: number;
}

/** One setting on the wheel. What has been changed is bright: the wheel itself shows what makes this recipe. */
export const Line = memo(function Line({
  label,
  value,
  touched,
  kind,
  index,
  chosen,
  at,
  alone,
  lift,
  busy,
  size,
  width,
}: LineProps) {
  const accent = useAccent();
  const seat = useSeat(index);
  const { spacing, beyond, band, strengths, aside } = size;
  const clear = touched ? TOUCHED : UNTOUCHED;
  const place = useAnimatedStyle(() => {
    const far = seat.value - at.value;
    const steps = Math.abs(far);
    const away = Math.min(1, steps);
    const way = spacing * away + beyond * Math.max(0, steps - 1);
    return {
      opacity:
        interpolate(steps, [0, 1, 2, 3], [1, clear * strengths[0], clear * strengths[1], 0], 'clamp') *
        (1 - away * Math.max(alone.value, STEPS_BACK * busy.value)),
      transform: [{ translateY: (far < 0 ? -way : way + band * away) - lift.value }],
    };
  });
  const grown = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(Math.abs(seat.value - at.value), [0, 1], [1, aside], 'clamp') }],
  }));
  const beside = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(seat.value - at.value), [0.15, 0.85], [0, 1], 'clamp'),
  }));
  const here = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(seat.value - at.value), [0.15, 0.85], [1, 0], 'clamp'),
  }));
  const room = width - 2 * MARGIN - INDENT;
  const letters = lineLetters(size, room, kind, label, value);
  const height = size.letters * 1.3;
  const text = (fontSize: number) => [styles.letters, { fontSize, lineHeight: height }];
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS / 2)}
      style={StyleSheet.absoluteFill}
    >
      <Animated.View style={[styles.line, { top: size.chosen - height / 2, height }, place]}>
        <Animated.View style={[styles.label, grown]}>
          <Txt numberOfLines={1} allowFontScaling={false} style={text(letters.label)}>
            {label}
          </Txt>
        </Animated.View>
        <Animated.View style={[styles.value, grown]}>
          <Animated.View style={beside}>
            <Txt numberOfLines={1} allowFontScaling={false} style={text(letters.beside)}>
              {value}
            </Txt>
          </Animated.View>
          {kind !== 'words' && (
            <Animated.View style={[styles.here, here]}>
              <Txt
                numberOfLines={1}
                allowFontScaling={false}
                style={[...text(letters.value), { color: accent }]}
              >
                {chosen ? <Live value={value} /> : value}
              </Txt>
            </Animated.View>
          )}
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
});

/** The value of a recipe, or the one a finger is turning to. */
function Live({ value }: { value: string }): string {
  return useLive((state) => state.text) ?? value;
}

const styles = StyleSheet.create({
  seat: { position: 'absolute', left: 0, right: 0 },
  line: { position: 'absolute', left: MARGIN + INDENT, right: MARGIN },
  label: { position: 'absolute', left: 0, transformOrigin: 'left center' },
  value: { position: 'absolute', right: 0, transformOrigin: 'right center' },
  // Wider than the value of the recipe: the one a finger turns to can be longer.
  here: { position: 'absolute', right: 0, width: 200, alignItems: 'flex-end' },
  letters: { fontFamily: FONT.regular, letterSpacing: -0.3, color: COLOR.chalk },
});
