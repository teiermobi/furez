import { useEffect, useMemo, useState } from 'react';
import { usePanGesture } from 'react-native-gesture-handler';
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
import { landing, wrap } from '../core/scenes';
import { PHOTO_IDS, type PhotoId } from '../core/stores';
import { prefer, useApp } from '../state/library';

/** The scenes behind one page, and which of them is seen. The dial and every recipe share the chosen one. */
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
        // The empty place for the own photo is only a question, not a choice.
        if (id !== undefined && (id !== 'own' || useApp.getState().preferences.ownPhoto !== null))
          void prefer({ photo: id });
      },
    }),
    [ids, centre, turn, told, at],
  );
}

/** The finger goes this part of the width for a whole scene. */
const REACH = 0.8;
/** The edge belongs to the way back. */
const EDGE = 24;
const SHOW_MS = 160;
const TELL_MS = 1400;
const HUSH_MS = 500;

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

/**
 * Sideways to the next scene. Nothing moves sideways: how far the finger has gone is how much of the next photo shines
 * through. The first few points decide between this and whatever goes up and down on the same page.
 */
export function useSceneSwipe({ ids, centre, turn, told, come }: Stage, width: number, onSwipe: () => void) {
  const count = ids.length;
  const from = useSharedValue(0);
  const grabbedAt = useSharedValue(0);
  const felt = useSharedValue(0);
  return usePanGesture({
    activeOffsetX: [-10, 10],
    failOffsetY: [-12, 12],
    hitSlop: { left: -EDGE },
    onActivate: (event) => {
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
      grabbedAt.value = event.translationX;
      cancelAnimation(told);
      told.value = withTiming(1, { duration: SHOW_MS, reduceMotion: ReduceMotion.Never });
      scheduleOnRN(prepareTicks);
      scheduleOnRN(onSwipe);
    },
    onUpdate: (event) => {
      'worklet';
      const gone = (event.translationX - grabbedAt.value) / (width * REACH);
      turn.value = Math.min(1, Math.max(-1, from.value - gone));
      const over = Math.round(turn.value);
      if (over === felt.value) return;
      felt.value = over;
      scheduleOnRN(tick);
    },
    onDeactivate: (event) => {
      'worklet';
      const to = landing(turn.value, -event.velocityX / (width * REACH));
      if (to !== felt.value && to !== 0) scheduleOnRN(tick);
      turn.value = withTiming(
        to,
        {
          duration: 160 + 300 * Math.abs(to - turn.value),
          easing: Easing.out(Easing.quad),
          // One photo shining through another is no motion.
          reduceMotion: ReduceMotion.Never,
        },
        (finished) => {
          if (!finished) return;
          const next = wrap(centre.value + to, count);
          centre.value = next;
          turn.value = 0;
          tellScene(told);
          if (to !== 0) scheduleOnRN(come, next);
        },
      );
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
