import { useCallback, useEffect, useState } from 'react';
import { BackHandler, useWindowDimensions } from 'react-native';
import { usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import { Easing, ReduceMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { RowId } from '../core/describe';
import { speedAtEnd } from '../core/dial';

/** All settings go out, the one comes in. */
const CHANGE_MS = 420;
/** The finger goes this part of the width for the whole way back. */
const REACH = 0.7;
const FAR_ENOUGH = 0.3;
const FAST_ENOUGH = 500;

export interface OneSetting {
  /** The setting on the page, also while it goes. */
  id: RowId | undefined;
  /** It is there to be changed; otherwise all of them are in sight. */
  on: boolean;
  /** 0 shows all settings, 1 the one: the only thing that moves the page. */
  part: SharedValue<number>;
  open: (id: RowId) => void;
  close: () => void;
  /** From the left edge, as everywhere in the system: the finger drives the way back. */
  back: PanGesture;
}

/** The page of a recipe shows all of its settings, or one of them. */
export function useOneSetting(): OneSetting {
  const { width } = useWindowDimensions();
  const [{ id, on }, setState] = useState<{ id: RowId | undefined; on: boolean }>({
    id: undefined,
    on: false,
  });
  const part = useSharedValue(0);

  const go = useCallback(
    (to: 0 | 1): void => {
      'worklet';
      part.value = withTiming(to, {
        duration: CHANGE_MS * Math.max(0.4, Math.abs(to - part.value)),
        easing: Easing.inOut(Easing.quad),
        // One thing fading into another is no motion.
        reduceMotion: ReduceMotion.Never,
      });
    },
    [part],
  );
  const open = useCallback(
    (next: RowId): void => {
      setState({ id: next, on: true });
      go(1);
    },
    [go],
  );
  const gone = useCallback((): void => {
    setState((state) => ({ ...state, on: false }));
  }, []);
  const close = useCallback((): void => {
    gone();
    go(0);
  }, [go, gone]);

  useEffect(() => {
    if (!on) return;
    const pressed = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => {
      pressed.remove();
    };
  }, [on, close]);

  const began = useSharedValue({ x: 0, time: 0 });
  const first = useSharedValue(0);
  const back = usePanGesture({
    enabled: on,
    activeOffsetX: 8,
    failOffsetY: [-24, 24],
    onBegin: ({ absoluteX }) => {
      'worklet';
      began.value = { x: absoluteX, time: Date.now() };
    },
    onActivate: ({ absoluteX }) => {
      'worklet';
      first.value = absoluteX - began.value.x;
    },
    onUpdate: ({ translationX }) => {
      'worklet';
      part.value = 1 - Math.min(1, Math.max(0, translationX / (width * REACH)));
    },
    onDeactivate: ({ absoluteX, velocityX }) => {
      'worklet';
      const way = absoluteX - began.value.x;
      const speed = speedAtEnd(way, first.value, Date.now() - began.value.time, velocityX);
      const leaves = speed > FAST_ENOUGH || (way > width * REACH * FAR_ENOUGH && speed > -100);
      if (leaves) scheduleOnRN(gone);
      go(leaves ? 0 : 1);
    },
  });
  return { id, on, part, open, close, back };
}
