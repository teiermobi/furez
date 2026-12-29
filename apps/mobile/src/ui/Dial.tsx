import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { prepareTicks, SoftEdges, tick } from '../../modules/dial-touch';
import { clampIndex } from '../core/dial';
import { noteTurn } from '../state/log';
import { Mark } from './Press';
import { COLOR, FONT, LARGEST_DIAL_TEXT, MARGIN, ON_PHOTO, useAccent } from './theme';
import { Txt } from './Txt';

export interface DialName {
  key: string;
  name: string;
  /** Stands before the name in the accent: the slot of the camera. */
  prefix?: string | undefined;
  /** Said by VoiceOver after the name. */
  detail?: string | undefined;
}

/** Points from one name to the next. */
const SPACING = 66;
const NAME_SIZE = 34;
const NAME_LINE = 44;
const SMALLEST_NAME = 23;
/** A name this long still fits at full size. */
const FULL_SIZE_LETTERS = 17;
/** The mark stands this far in front of the names. */
const MARK_ROOM = 16;
/** Closer than this to a detent (in names) the dial stands on it. */
const STANDING = 0.02;
/** Slower than this (points per frame) nobody sees it move. */
const CREEPING = 0.5;
/** How a flick runs out: between the two speeds iOS knows, so one flick turns a handful of names and stops softly. */
const RUN_OUT = 0.9955;
/** More ticks than one in so many ms are a rattle. */
const TICK_PAUSE = 70;
/** Longer than this (ms) without a new place, and the finger stood still: no frame was late. */
const STILL = 100;
/** A turn of so few frames says nothing. */
const SHORT = 10;

/** How clearly a name is seen at a distance from the mark (points): full on it, a step back beside it, then gone. */
const DISTANCES = [0, 20, 44, 88, 150, 210];
const STRENGTHS = [1, 1, 0.66, 0.6, 0.36, 0];

/**
 * The film dial of the camera interface: the names turn behind a mark that stays. The turning is the system's own
 * scrolling, so the finger, the run-out and the soft stop on a name are one movement at the full rate of the display,
 * and a touch catches it at any time. Nothing else is calculated for the names: they are all there from the start, and
 * the soft edges stand still. The photo reads its place from `position`. React hears of the dial when it rests.
 */
export function Dial({
  names,
  position,
  at,
  height,
  onRest,
  onOpen,
  label,
  hint,
}: {
  names: readonly DialName[];
  position: SharedValue<number>;
  /** Where the dial stands according to the page. Only a change from elsewhere moves it there. */
  at: number;
  /** The mark stands in the middle of it. */
  height: number;
  onRest: (index: number) => void;
  onOpen: (index: number) => void;
  label: string;
  hint?: string;
}) {
  const count = names.length;
  const list = useAnimatedRef<Animated.ScrollView>();
  const [start] = useState(() => ({ x: 0, y: at * SPACING }));
  const [rested, setRested] = useState(at);
  const stood = useRef(at);
  const held = useSharedValue(false);
  const ticked = useSharedValue(0);
  const turn = useSharedValue({ frames: 0, time: 0, last: 0, longest: 0 });

  const turnTo = useCallback(
    (index: number, animated: boolean): void => {
      list.current?.scrollTo({ y: index * SPACING, animated });
    },
    [list],
  );
  // A recipe is new or gone: whoever comes back finds the dial on the right one.
  useLayoutEffect(() => {
    stood.current = at;
    setRested(at);
    turnTo(at, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `at` follows the dial itself, see below.
  }, [names, turnTo]);
  useLayoutEffect(() => {
    if (at === stood.current) return;
    stood.current = at;
    setRested(at);
    turnTo(at, false);
  }, [at, turnTo]);

  const rest = useCallback(
    (index: number): void => {
      if (stood.current === index) return;
      stood.current = index;
      setRested(index);
      onRest(index);
    },
    [onRest],
  );
  /** Tells React when the dial stands on a name. */
  const arrive = (y: number): boolean => {
    'worklet';
    const index = clampIndex(Math.round(y / SPACING), count);
    if (Math.abs(y / SPACING - index) > STANDING) return false;
    scheduleOnRN(rest, index);
    const { frames, time, longest } = turn.value;
    if (frames > SHORT) scheduleOnRN(noteTurn, frames, time / frames, longest);
    turn.value = { frames: 0, time: 0, last: 0, longest: 0 };
    return true;
  };
  const scroll = useAnimatedScrollHandler({
    onScroll: ({ contentOffset }) => {
      const moved = Math.abs(contentOffset.y / SPACING - position.value) * SPACING;
      position.value = contentOffset.y / SPACING;
      const now = Date.now();
      turn.modify((all) => {
        'worklet';
        const passed = now - all.last;
        if (passed < STILL) {
          all.frames += 1;
          all.time += passed;
          all.longest = Math.max(all.longest, passed);
        }
        all.last = now;
        return all;
      }, false);
      // The last event of a movement does not always come: after a bounce at the end of the row it can be missing.
      if (!held.value && moved < CREEPING) arrive(contentOffset.y);
    },
    onBeginDrag: () => {
      held.value = true;
    },
    onEndDrag: ({ contentOffset, velocity }) => {
      held.value = false;
      // Let go between two names, the system leads it to one by itself.
      if (!velocity || Math.abs(velocity.y) < 0.01) arrive(contentOffset.y);
    },
    onMomentumEnd: ({ contentOffset: { y } }) => {
      if (held.value || arrive(y)) return;
      // A touch caught it between two names.
      scrollTo(list, 0, clampIndex(Math.round(y / SPACING), count) * SPACING, true);
    },
  });
  useAnimatedReaction(
    () => clampIndex(Math.round(position.value), count),
    (now, before) => {
      if (before === null || now === before) return;
      const time = Date.now();
      if (time - ticked.value < TICK_PAUSE) return;
      ticked.value = time;
      scheduleOnRN(tick);
    },
    [count],
  );

  const step = (by: number): void => {
    const next = clampIndex(rested + by, count);
    if (next !== rested) turnTo(next, true);
  };
  const said = names[clampIndex(rested, count)];
  const room = (height - SPACING) / 2;
  return (
    <View
      style={StyleSheet.absoluteFill}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityValue={{ text: [said?.prefix, said?.name, said?.detail].filter(Boolean).join(', ') }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (actionName === 'increment') step(1);
        else if (actionName === 'decrement') step(-1);
        else onOpen(rested);
      }}
    >
      <SoftEdges distances={DISTANCES} strengths={STRENGTHS} style={styles.whole}>
        <Animated.ScrollView
          ref={list}
          onScroll={scroll}
          scrollEventThrottle={1}
          onTouchStart={prepareTicks}
          contentOffset={start}
          contentContainerStyle={{ paddingVertical: room }}
          contentInsetAdjustmentBehavior="never"
          snapToInterval={SPACING}
          decelerationRate={RUN_OUT}
          showsVerticalScrollIndicator={false}
          scrollsToTop={false}
          style={styles.whole}
        >
          {names.map((name, index) => (
            <Name
              key={name.key}
              name={name}
              onPress={() => {
                if (Math.abs(position.value - index) > STANDING) {
                  turnTo(index, true);
                  return;
                }
                rest(index);
                onOpen(index);
              }}
            />
          ))}
        </Animated.ScrollView>
      </SoftEdges>
      <View style={[styles.mark, { top: height / 2 - MARK / 2 }]} pointerEvents="none">
        <Mark height={MARK} />
      </View>
    </View>
  );
}

function Name({ name: { name, prefix }, onPress }: { name: DialName; onPress: () => void }) {
  const accent = useAccent();
  const letters = name.length + (prefix === undefined ? 0 : prefix.length + 1);
  const fontSize = Math.max(SMALLEST_NAME, Math.min(NAME_SIZE, (NAME_SIZE * FULL_SIZE_LETTERS) / letters));
  return (
    <Pressable onPress={onPress} style={styles.name}>
      <Txt numberOfLines={1} style={[styles.text, { fontSize }]} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
        {prefix !== undefined && (
          <Txt style={{ fontSize, lineHeight: NAME_LINE, color: accent }}>{`${prefix}  `}</Txt>
        )}
        {name}
      </Txt>
    </Pressable>
  );
}

const MARK = 32;
const styles = StyleSheet.create({
  whole: { flex: 1 },
  mark: { position: 'absolute', left: MARGIN - 3 },
  name: {
    height: SPACING,
    justifyContent: 'center',
    paddingLeft: MARGIN + MARK_ROOM - 3,
    paddingRight: MARGIN,
  },
  text: {
    ...ON_PHOTO,
    fontFamily: FONT.regular,
    color: COLOR.chalk,
    letterSpacing: -0.4,
    // Without its own height the line keeps the one of small text and cuts the letters off.
    lineHeight: NAME_LINE,
  },
});
