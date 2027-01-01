import { memo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { prepareTicks, tick } from '../../modules/dial-touch';
import { clampIndex, DECIDED, speedAtEnd, upright } from '../core/dial';
import { leansTo, restingPlace, settled, stepsOf, under, type Passage } from '../core/wipe';
import { LookPhoto } from '../look/LookPhoto';
import type { Stage } from '../look/stage';
import { goTo, goToRecipe, hold, type Wipe } from '../look/wipe';
import { CARD_MARGIN, fitting, NAMES, type HomeLayout } from './layout';
import { Mark } from './Press';
import { COLOR, CORNER, FONT, LARGEST_DIAL_TEXT, MARGIN, TARGET, useAccent } from './theme';
import { Txt } from './Txt';

export interface RecipeName {
  key: string;
  name: string;
  /** The slot of the camera it lies on. */
  slot?: string | undefined;
  /** The slot holds an older state of it: its sign steps back. */
  faded?: boolean | undefined;
  film: string;
  /** Said by VoiceOver after the name. */
  detail: string;
}

/** The small photo in the corner, which leads to the next scene. */
export const CORNER_PHOTO = 54;
export const CORNER_INSET = 14;
/** A finger beside it still means it. */
const NEAR = 10;
/** After so long (ms) without a movement a finger stands still. */
const STILL_MS = 80;
/** At both ends everything gives way so far (points, for a whole swipe beyond). */
const GIVES = 44;
/** Names go a little to the side while they come and go. */
const DRIFT = 14;
/** One is gone before the next one comes: two on top of each other nobody can read. */
const COMES = 7;
const LARGEST = 34;
const SMALLEST = 22;

/**
 * One photo for all recipes: a finger that goes to the side takes the next look in across it. One swipe is one recipe,
 * however hard it was (core/wipe.ts). Everything that moves does so on the UI thread; React hears where it goes as soon as
 * that is clear.
 */
export function RecipePhoto({
  wipe,
  stage,
  names,
  at,
  layout: { photo, names: below },
  top,
  seen,
  onCome,
  onOpen,
  onScene,
  actions,
  label,
  hint,
  children,
}: {
  wipe: Wipe;
  stage: Stage;
  names: readonly RecipeName[];
  /** The recipe that is seen, or the one it is on its way to. */
  at: number;
  layout: HomeLayout;
  /** Where the photo begins, and how much of it is seen: a message above takes its room from it. */
  top: number;
  seen: number;
  onCome: (index: number) => void;
  onOpen: (index: number) => void;
  /** The next scene. Called on the UI thread. */
  onScene: () => void;
  /** What VoiceOver offers beside changing the recipe. */
  actions: readonly { name: string; label: string; run: () => void }[];
  label: string;
  hint: string;
  /** What stands in the corner of the photo. */
  children: ReactNode;
}) {
  const { position, aim, way, between } = wipe;
  const count = names.length;
  const { width } = photo;

  const began = useSharedValue({ x: 0, y: 0, time: 0 });
  const mine = useSharedValue(false);
  const moved = useSharedValue(0);
  const grip = useSharedValue({ from: 0, at: 0, first: 0, felt: 0 });
  const lastPlace = (): number => {
    'worklet';
    return (way.value?.length ?? count) - 1;
  };
  const feel = (place: number): void => {
    'worklet';
    if (place === grip.value.felt) return;
    grip.value = { ...grip.value, felt: place };
    scheduleOnRN(tick);
  };
  const pan = usePanGesture({
    minDistance: DECIDED,
    onBegin: ({ absoluteX, absoluteY }) => {
      'worklet';
      // All of it counts from where the finger came down, as its own way begins anew once it is recognised.
      began.value = { x: absoluteX, y: absoluteY, time: Date.now() };
      scheduleOnRN(prepareTicks);
    },
    onActivate: ({ absoluteX, absoluteY }) => {
      'worklet';
      const across = absoluteX - began.value.x;
      mine.value = upright(absoluteY - began.value.y, across);
      if (!mine.value) return;
      moved.value = Date.now();
      hold(wipe);
      grip.value = { from: aim.value, at: position.value, first: across, felt: aim.value };
    },
    onUpdate: ({ absoluteX }) => {
      'worklet';
      if (!mine.value) return;
      moved.value = Date.now();
      const across = absoluteX - began.value.x;
      const { from, at: start, first } = grip.value;
      const last = lastPlace();
      // It goes along from where it is, so that nothing jumps.
      position.value = under(from, start, stepsOf(first - across, width), last);
      feel(leansTo(from, stepsOf(-across, width), last));
    },
    onDeactivate: ({ absoluteX, velocityX }) => {
      'worklet';
      if (!mine.value) return;
      const across = absoluteX - began.value.x;
      const lasted = Date.now() - began.value.time;
      const { from, first } = grip.value;
      // A finger that stands still tells nothing, and the system keeps the speed from before.
      const reported = Date.now() - moved.value > STILL_MS ? 0 : velocityX;
      const perSecond = stepsOf(-speedAtEnd(across, first, lasted, reported), width);
      const place = restingPlace(from, { steps: stepsOf(-across, width), lasted, perSecond }, lastPlace());
      feel(place);
      const index = settled(place, way.value);
      goTo(wipe, place, perSecond);
      scheduleOnRN(onCome, index);
    },
  });

  const pressed = useSharedValue(0);
  const inCorner = (x: number, y: number): boolean => {
    'worklet';
    const reach = CORNER_INSET + CORNER_PHOTO + NEAR;
    return x > width - reach && y > seen - reach && y < seen;
  };
  const tap = useTapGesture({
    maxDistance: DECIDED,
    onBegin: ({ x, y }) => {
      'worklet';
      if (!inCorner(x, y)) pressed.value = withTiming(1, { duration: 90 });
    },
    onActivate: ({ x, y }) => {
      'worklet';
      if (inCorner(x, y)) onScene();
      else scheduleOnRN(onOpen, settled(aim.value, way.value));
    },
    onFinalize: () => {
      'worklet';
      pressed.value = withTiming(0, { duration: 220 });
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const gives = useAnimatedStyle(() => {
    const beyond = position.value - clampIndex(position.value, way.value?.length ?? count);
    return { transform: [{ translateX: -beyond * GIVES }] };
  });
  const press = useAnimatedStyle(() => ({ transform: [{ scale: 1 - 0.012 * pressed.value }] }));

  // The names around the recipe, and around the one that is still seen while it goes.
  const [near, setNear] = useState({ at, before: at });
  if (near.at !== at) setNear({ at, before: near.at });
  const around = (index: number): boolean =>
    Math.abs(index - near.at) <= 2 || Math.abs(index - near.before) <= 1;

  const step = (by: number): void => {
    const to = clampIndex(at + by, count);
    if (to === at) return;
    scheduleOnUI(goToRecipe, wipe, to);
    onCome(to);
  };
  const said = names[clampIndex(at, count)];
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        collapsable={false}
        style={[styles.place, { top, height: below - top + NAMES + 10 }, gives]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityValue={{ text: [said?.slot, said?.name, said?.detail].filter(Boolean).join(', ') }}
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
        <Animated.View style={[styles.card, { width, height: seen }, press]}>
          <LookPhoto looks={wipe} size={photo} stage={stage} />
          {children}
        </Animated.View>
        <View style={[styles.names, { top: below - top }]} pointerEvents="none">
          <View style={styles.mark}>
            <Mark height={32} />
          </View>
          {names.map(
            (name, index) =>
              around(index) && (
                <Name key={name.key} name={name} index={index} between={between} room={width} />
              ),
          )}
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const Name = memo(function Name({
  name: { name, slot, faded, film },
  index,
  between,
  room,
}: {
  name: RecipeName;
  index: number;
  between: SharedValue<Passage>;
  /** The width of the photo above it. */
  room: number;
}) {
  const accent = useAccent();
  const place = useAnimatedStyle(() => {
    const { left, right, part } = between.value;
    const away = index === left ? -part : index === right ? 1 - part : 1;
    return {
      opacity: Math.min(1, Math.max(0, (0.5 - Math.abs(away)) * COMES)),
      transform: [{ translateX: away * DRIFT }],
    };
  });
  // The button on the right has its own place.
  const size = fitting(name, room - NAME_LEFT - TARGET - 20, LARGEST, SMALLEST);
  return (
    <Animated.View style={[styles.name, place]}>
      <Txt
        numberOfLines={1}
        maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
        style={[styles.letters, { fontSize: size }]}
      >
        {name}
      </Txt>
      <Txt kind="small" color={COLOR.plain} numberOfLines={1} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
        {slot !== undefined && (
          <Txt kind="small" style={{ color: faded ? COLOR.faint : accent }}>{`${slot}   `}</Txt>
        )}
        {film}
      </Txt>
    </Animated.View>
  );
});

/** From the edge of the photo to the name, which stands on the margin of the page with its mark. */
const NAME_LEFT = MARGIN - CARD_MARGIN + 14;

const styles = StyleSheet.create({
  place: { position: 'absolute', left: CARD_MARGIN, right: CARD_MARGIN },
  card: {
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: CORNER.photo,
    borderCurve: 'continuous',
  },
  names: { position: 'absolute', left: 0, right: 0, height: NAMES },
  mark: { position: 'absolute', left: MARGIN - CARD_MARGIN, top: 6 },
  name: { position: 'absolute', left: NAME_LEFT, right: TARGET + 20 },
  letters: { fontFamily: FONT.regular, lineHeight: 44, color: COLOR.chalk, letterSpacing: -0.4 },
});
