import { memo, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { prepareTicks, tick } from '../../modules/dial-touch';
import { clampIndex, DECIDED, DETENT, follow, restingName, upright, type Grip } from '../core/dial';
import { asLetters, seenAt } from '../look/legible';
import type { Sideways } from '../look/stage';
import { ASIDE, NAME_ROOM, nameSize } from './layout';
import { Mark } from './Press';
import { COLOR, FONT, LARGEST_DIAL_TEXT, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

export interface DialName {
  key: string;
  name: string;
  /** Stands before the name, at the mark in the accent: the slot of the camera. */
  prefix?: string | undefined;
  /** The slot holds an older state of it: its sign steps back. */
  faded?: boolean | undefined;
  /** The film simulation, small under the name at the mark. */
  film: string;
  /** Said by VoiceOver after the name. */
  detail: string;
}

const LINE = 44;
const MARK = 32;
/** So many names on both sides of the mark are there, also while a finger pulls fast. */
const AROUND = 5;
/** More ticks than one in so many ms are a rattle. */
const TICK_PAUSE = 70;
/** After so long (ms) without a movement a finger stands still. */
const STILL_MS = 80;
/** While the dial turns all names are clear, and for a moment after it: whoever swipes on sees no flicker. */
const CLEAR_MS = 140;
const STAYS_MS = 250;
const QUIET_MS = 520;
/** This close to a name (in names) the dial has come to rest: the spring goes on where nobody sees it. */
const THERE = 0.01;
/** The spring takes a flick over at its own speed, up to where it would swing beyond the name. */
const TAKES_OVER = Math.sqrt(DETENT.stiffness);

/** The sign of the slot stands before the name, with room in between. */
export const lettersOf = ({ name, prefix }: Pick<DialName, 'name' | 'prefix'>): number =>
  name.length + (prefix === undefined ? 0 : prefix.length + 1);

/** From one name to the next. */
const spacingOf = (small: boolean): number => (small ? 84 : 96);

/**
 * The film dial of the camera interface: the names turn behind a mark that stays. One swipe is one recipe, however hard
 * it was, and nothing goes on once the finger has left (core/dial.ts). The photo reads the place from `position`; names
 * and photo move on the UI thread. React hears where the dial goes as soon as that is clear. `turning` goes to 1 while
 * the dial turns, and back to 0 once it has come to rest.
 */
export function Dial({
  names,
  position,
  turning,
  at,
  height,
  beside,
  onCome,
  onOpen,
  actions,
  label,
  hint,
}: {
  names: readonly DialName[];
  /** Whoever changes the names also puts it on the right one. */
  position: SharedValue<number>;
  /** Only the dial changes it. */
  turning: SharedValue<number>;
  /** The name at the mark, or the one it is on its way to. */
  at: number;
  /** The mark stands in the middle of it. */
  height: number;
  /** What a finger does here to the sides. */
  beside: Sideways;
  onCome: (index: number) => void;
  onOpen: (index: number) => void;
  /** What VoiceOver offers beside turning. */
  actions: readonly { name: string; label: string; run: () => void }[];
  label: string;
  hint: string;
}) {
  const count = names.length;
  const small = height < 700;
  const spacing = spacingOf(small);
  const aim = useSharedValue(at);
  useEffect(() => {
    aim.value = at;
  }, [at, aim, names]);

  // Clear or quiet, it goes on from what is seen now. A fade is no motion.
  const comesToRest = useSharedValue(false);
  const nowTurns = (): void => {
    'worklet';
    comesToRest.value = false;
    turning.value = withTiming(1, { duration: CLEAR_MS, reduceMotion: ReduceMotion.Never });
  };
  useAnimatedReaction(
    () => comesToRest.value && Math.abs(position.value - aim.value) < THERE,
    (rests) => {
      if (!rests) return;
      comesToRest.value = false;
      turning.value = withDelay(
        STAYS_MS,
        withTiming(0, {
          duration: QUIET_MS,
          easing: Easing.inOut(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
        ReduceMotion.Never,
      );
    },
  );

  const go = (to: number, namesPerSecond = 0): void => {
    'worklet';
    const way = to - position.value;
    aim.value = to;
    const fastest = TAKES_OVER * Math.abs(way);
    nowTurns();
    position.value = withSpring(to, {
      ...DETENT,
      velocity: Math.max(-fastest, Math.min(fastest, way * namesPerSecond > 0 ? namesPerSecond : 0)),
    });
    comesToRest.value = true;
    scheduleOnRN(onCome, to);
  };

  const began = useSharedValue({ x: 0, y: 0, time: 0 });
  const turns = useSharedValue(true);
  const moved = useSharedValue(0);
  const grip = useSharedValue<Grip>({ from: 0, at: 0, finger: 0, pulls: false });
  const inNames = (down: number, speed: number) => {
    'worklet';
    return {
      finger: -down / spacing,
      lasted: Date.now() - began.value.time,
      namesPerSecond: -speed / spacing,
    };
  };
  const goAlong = (finger: ReturnType<typeof inNames>): void => {
    'worklet';
    const next = follow(grip.value, position.value, finger, count);
    grip.value = next.grip;
    position.value = next.at;
  };
  const pan = usePanGesture({
    // One gesture for both ways: two that wait for each other lose the hardest flicks. All of it counts from where the
    // finger came down, as its own way begins anew once it is recognised.
    minDistance: DECIDED,
    onBegin: ({ absoluteX, absoluteY }) => {
      'worklet';
      began.value = { x: absoluteX, y: absoluteY, time: Date.now() };
      scheduleOnRN(prepareTicks);
    },
    onActivate: ({ absoluteX, absoluteY }) => {
      'worklet';
      const across = absoluteX - began.value.x;
      const down = absoluteY - began.value.y;
      turns.value = upright(across, down);
      if (!turns.value) {
        beside.grab(across);
        return;
      }
      moved.value = Date.now();
      nowTurns();
      cancelAnimation(position);
      grip.value = {
        from: clampIndex(Math.round(aim.value), count),
        at: position.value,
        finger: -down / spacing,
        pulls: false,
      };
    },
    onUpdate: ({ absoluteX, absoluteY, velocityY }) => {
      'worklet';
      if (!turns.value) {
        beside.pull(absoluteX - began.value.x);
        return;
      }
      moved.value = Date.now();
      goAlong(inNames(absoluteY - began.value.y, velocityY));
    },
    onDeactivate: ({ absoluteX, absoluteY, velocityX, velocityY }) => {
      'worklet';
      if (!turns.value) {
        beside.letGo(absoluteX - began.value.x, Date.now() - began.value.time, velocityX);
        return;
      }
      // A finger that stands still tells nothing, and the system keeps the speed from before.
      const speed = Date.now() - moved.value > STILL_MS ? 0 : velocityY;
      const finger = inNames(absoluteY - began.value.y, speed);
      if (grip.value.pulls) goAlong(finger);
      go(restingName(grip.value, position.value, finger, count), finger.namesPerSecond);
    },
  });
  const tap = useTapGesture({
    maxDistance: DECIDED,
    onActivate: ({ y }) => {
      'worklet';
      const index = Math.round(position.value + (y - height / 2) / spacing);
      if (index < 0 || index >= count || Math.abs(index - position.value) > 2.5) return;
      if (index === aim.value) scheduleOnRN(onOpen, index);
      else go(index);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const ticked = useSharedValue(0);
  const [middle, setMiddle] = useState(at);
  useAnimatedReaction(
    () => clampIndex(Math.round(position.value), count),
    (now, before) => {
      if (before === null || now === before) return;
      scheduleOnRN(setMiddle, now);
      const time = Date.now();
      if (time - ticked.value < TICK_PAUSE) return;
      ticked.value = time;
      scheduleOnRN(tick);
    },
    [count],
  );

  const row = useAnimatedStyle(() => ({ transform: [{ translateY: -position.value * spacing }] }), [spacing]);

  const step = (by: number): void => {
    const to = clampIndex(at + by, count);
    if (to === at) return;
    aim.value = to;
    nowTurns();
    position.value = withSpring(to, DETENT);
    comesToRest.value = true;
    onCome(to);
  };
  const said = names[clampIndex(at, count)];
  const first = Math.max(0, middle - AROUND);
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        style={StyleSheet.absoluteFill}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityValue={{ text: [said?.prefix, said?.name, said?.detail].filter(Boolean).join(', ') }}
        accessibilityActions={[
          { name: 'increment' },
          { name: 'decrement' },
          { name: 'activate' },
          ...actions.map(({ name, label: words }) => ({ name, label: words })),
        ]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          if (actionName === 'increment') step(1);
          else if (actionName === 'decrement') step(-1);
          else if (actionName === 'activate') onOpen(at);
          else actions.find(({ name }) => name === actionName)?.run();
        }}
      >
        {/* One thing moves, however many names there are. */}
        <Animated.View style={[styles.row, { top: height / 2 - LINE / 2 }, row]} pointerEvents="none">
          {names.slice(first, middle + AROUND + 1).map((name, seat) => (
            <Name
              key={name.key}
              name={name}
              index={first + seat}
              position={position}
              turning={turning}
              marked={first + seat === middle}
              top={(first + seat) * spacing}
              small={small}
            />
          ))}
        </Animated.View>
        <View style={[styles.mark, { top: (height - MARK) / 2 }]} pointerEvents="none">
          <Mark height={MARK} />
        </View>
      </View>
    </GestureDetector>
  );
}

const Name = memo(function Name({
  name: { name, prefix, faded, film },
  index,
  position,
  turning,
  marked,
  top,
  small,
}: {
  name: DialName;
  index: number;
  position: SharedValue<number>;
  turning: SharedValue<number>;
  marked: boolean;
  top: number;
  small: boolean;
}) {
  const accent = useAccent();
  const fontSize = nameSize(lettersOf({ name, prefix }));
  const clear = useAnimatedStyle(() => ({
    opacity: seenAt(Math.abs(index - position.value), turning.value, small),
  }));
  const grown = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(Math.abs(index - position.value), [0, 1], [1, ASIDE], 'clamp') }],
  }));
  const under = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(index - position.value), [0, 0.4], [1, 0], 'clamp'),
  }));
  // Without its own height the line keeps the one of small text and cuts the letters off.
  const size = { fontSize, lineHeight: LINE };
  const sign = faded ? COLOR.plain : asLetters(accent, COLOR.chalk);
  return (
    <Animated.View style={[styles.name, { top }, clear]}>
      <Animated.View style={[styles.grows, grown]}>
        <Txt numberOfLines={1} style={[styles.text, size]} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
          {prefix !== undefined && (
            <Txt style={{ ...size, color: marked ? sign : COLOR.chalk }}>{`${prefix}  `}</Txt>
          )}
          {name}
        </Txt>
      </Animated.View>
      <Animated.View style={under}>
        <Txt kind="small" color={COLOR.chalk} numberOfLines={1} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
          {film}
        </Txt>
      </Animated.View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  mark: { position: 'absolute', left: MARGIN - 3 },
  row: { position: 'absolute', left: 0, right: 0 },
  name: { position: 'absolute', ...NAME_ROOM },
  grows: { transformOrigin: 'left center' },
  text: {
    fontFamily: FONT.regular,
    color: COLOR.chalk,
    letterSpacing: -0.4,
  },
});
