import { useEffect, useMemo, useState } from 'react';
import { usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { prepareTicks, tick } from '../../modules/dial-touch';
import { DECIDED, speedAtEnd, upright } from '../core/dial';
import { landing, wrap } from '../core/scenes';
import { PHOTO_IDS, type PhotoId } from '../core/stores';
import { prefer, useApp } from '../state/library';
import { EDGE } from '../ui/BackEdge';

/** The scenes behind one page, and which of them is seen. The first page and every recipe share the chosen one. */
export interface Stage {
  ids: readonly PhotoId[];
  centre: SharedValue<number>;
  turn: SharedValue<number>;
  /** 1 while someone changes the scene and shortly after: then the page says which one it is. */
  told: SharedValue<number>;
  /** The scene that rests in the middle. */
  at: number;
  come: (index: number) => void;
}

const WITHOUT_OWN: readonly PhotoId[] = PHOTO_IDS.filter((id) => id !== 'own');
const FIRST = PHOTO_IDS.indexOf('landscape');

/** A scene that only this page looks at: turning it changes nothing for the others. */
export function useOwnStage(first: PhotoId): Stage {
  const own = useApp((state) => state.preferences.ownPhoto !== null);
  const ids = own ? PHOTO_IDS : WITHOUT_OWN;
  const [at, setAt] = useState(Math.max(0, ids.indexOf(first)));
  const centre = useSharedValue(at);
  const turn = useSharedValue(0);
  const told = useSharedValue(0);
  return useMemo(() => ({ ids, centre, turn, told, at, come: setAt }), [ids, centre, turn, told, at]);
}

/** `open` keeps a place for the person's own photo even when there is none yet. */
export function useStage(open = false): Stage {
  const { photo, ownPhoto } = useApp((state) => state.preferences);
  const ids = open || ownPhoto !== null ? PHOTO_IDS : WITHOUT_OWN;
  const wanted = photo === 'own' && ownPhoto === null ? FIRST : ids.indexOf(photo);
  const [at, setAt] = useState(wanted);
  const centre = useSharedValue(wanted);
  const turn = useSharedValue(0);
  const told = useSharedValue(0);
  // Another page has changed the scene.
  const [known, setKnown] = useState(wanted);
  if (known !== wanted) {
    setKnown(wanted);
    setAt(wanted);
  }
  useEffect(() => {
    if (centre.value === wanted) return;
    cancelAnimation(turn);
    centre.value = wanted;
    turn.value = 0;
  }, [wanted, centre, turn]);

  return useMemo(
    () => ({
      ids,
      centre,
      turn,
      told,
      at,
      come: (index: number): void => {
        setAt(index);
        const id = ids[index];
        const { photo: before, ownPhoto: own } = useApp.getState().preferences;
        if (id === undefined || id === before) return;
        // The empty place for the own photo is only a question, not a choice.
        if (id !== 'own' || own !== null) void prefer({ photo: id });
      },
    }),
    [ids, centre, turn, told, at],
  );
}

/** The finger goes this part of the width for a whole scene. */
const REACH = 0.8;
const SHOW_MS = 160;
const TELL_MS = 1400;
const HUSH_MS = 500;
/** So far beside the middle a tap still means the dots. */
const DOTS_REACH = 96;

/** Shows the name of the scene for a moment. */
export function tellScene(told: SharedValue<number>, stays = TELL_MS): void {
  'worklet';
  told.value = withTiming(1, { duration: SHOW_MS, reduceMotion: ReduceMotion.Never }, (finished) => {
    if (finished)
      told.value = withDelay(
        stays,
        withTiming(0, { duration: HUSH_MS, reduceMotion: ReduceMotion.Never }),
        ReduceMotion.Never,
      );
  });
}

/** Lets the picture go over to a neighbour, or back to where it was. It is the new middle when it has arrived. */
function useGoOver({ ids, centre, turn, told, come }: Stage) {
  const count = ids.length;
  return (to: number, duration: number): void => {
    'worklet';
    turn.value = withTiming(
      to,
      // One photo shining through another is no motion.
      { duration, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never },
      (finished) => {
        if (!finished) return;
        const next = wrap(centre.value + to, count);
        centre.value = next;
        turn.value = 0;
        tellScene(told);
        scheduleOnRN(come, next);
      },
    );
  };
}

const TAP_MS = 520;

/** A tap beside the middle of the dots, as on every row of dots of the system. What it does elsewhere the page knows. */
export function useDotsTap(
  stage: Stage,
  width: number,
  { from, to }: { from: number; to: number },
  elsewhere: () => void,
) {
  const { turn, told } = stage;
  const goOver = useGoOver(stage);
  return useTapGesture({
    onActivate: ({ x, y }) => {
      'worklet';
      if (y < from || y > to || Math.abs(x - width / 2) > DOTS_REACH) {
        scheduleOnRN(elsewhere);
        return;
      }
      if (turn.value !== 0) return;
      told.value = withTiming(1, { duration: SHOW_MS, reduceMotion: ReduceMotion.Never });
      scheduleOnRN(tick);
      goOver(x < width / 2 ? -1 : 1, TAP_MS);
    },
  });
}

/** One tap, and the next scene takes the place of this one. `onGo` hears at once which one that is. */
export function useNextScene(stage: Stage, onGo: (index: number) => void): () => void {
  const { ids, centre, turn } = stage;
  const goOver = useGoOver(stage);
  return () => {
    'worklet';
    if (turn.value !== 0) return;
    scheduleOnRN(tick);
    scheduleOnRN(onGo, wrap(centre.value + 1, ids.length));
    goOver(1, TAP_MS);
  };
}

/** A finger that goes to the side, for whoever reads it. `across` counts from where it came down. */
export interface Sideways {
  grab: (across: number) => void;
  pull: (across: number) => void;
  letGo: (across: number, lasted: number, speed: number) => void;
}

/**
 * Sideways to the next scene. Nothing moves sideways: how far the finger has gone is how much of the next photo shines
 * through.
 */
export function useSceneTurn(stage: Stage, width: number, onSwipe: () => void): Sideways {
  const { ids, centre, turn, told } = stage;
  const count = ids.length;
  const goOver = useGoOver(stage);
  const from = useSharedValue(0);
  const grabbedAt = useSharedValue(0);
  const felt = useSharedValue(0);
  return {
    grab: (across) => {
      'worklet';
      cancelAnimation(turn);
      // Caught on its way to a neighbour, the neighbour is the new middle.
      if (Math.abs(turn.value) > 0.5) {
        const by = Math.sign(turn.value);
        centre.value = wrap(centre.value + by, count);
        turn.value -= by;
      }
      from.value = turn.value;
      felt.value = 0;
      grabbedAt.value = across;
      cancelAnimation(told);
      told.value = withTiming(1, { duration: SHOW_MS, reduceMotion: ReduceMotion.Never });
      scheduleOnRN(prepareTicks);
      scheduleOnRN(onSwipe);
    },
    pull: (across) => {
      'worklet';
      const gone = (across - grabbedAt.value) / (width * REACH);
      turn.value = Math.min(1, Math.max(-1, from.value - gone));
      const over = Math.round(turn.value);
      if (over === felt.value) return;
      felt.value = over;
      scheduleOnRN(tick);
    },
    letGo: (across, lasted, speed) => {
      'worklet';
      const to = landing(turn.value, -speedAtEnd(across, grabbedAt.value, lasted, speed) / (width * REACH));
      if (to !== felt.value && to !== 0) scheduleOnRN(tick);
      goOver(to, 160 + 300 * Math.abs(to - turn.value));
    },
  };
}

/** The same as a gesture of its own, where nothing goes up and down. */
export function useSceneSwipe(stage: Stage, width: number, onSwipe: () => void, enabled: boolean) {
  const { grab, pull, letGo } = useSceneTurn(stage, width, onSwipe);
  const began = useSharedValue({ x: 0, y: 0, time: 0 });
  const mine = useSharedValue(false);
  return usePanGesture({
    enabled,
    minDistance: DECIDED,
    // The edge belongs to the way back.
    hitSlop: { left: -EDGE },
    onBegin: ({ absoluteX, absoluteY }) => {
      'worklet';
      began.value = { x: absoluteX, y: absoluteY, time: Date.now() };
    },
    onActivate: ({ absoluteX, absoluteY }) => {
      'worklet';
      const across = absoluteX - began.value.x;
      mine.value = !upright(across, absoluteY - began.value.y);
      if (mine.value) grab(across);
    },
    onUpdate: ({ absoluteX }) => {
      'worklet';
      if (mine.value) pull(absoluteX - began.value.x);
    },
    onDeactivate: ({ absoluteX, velocityX }) => {
      'worklet';
      if (mine.value) letGo(absoluteX - began.value.x, Date.now() - began.value.time, velocityX);
    },
  });
}

/** The same without a finger, for VoiceOver. */
export function useSceneStep({ ids, at, come, centre, turn, told }: Stage): (by: 1 | -1) => void {
  return (by) => {
    const next = wrap(at + by, ids.length);
    turn.value = 0;
    centre.value = next;
    tellScene(told);
    come(next);
  };
}
