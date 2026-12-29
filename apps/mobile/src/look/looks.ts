import { DEFAULT_SETTINGS, type RecipeSettings } from '@frs/domain';
import { useState } from 'react';
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { approach, mixedAt } from '../core/dial';
import { lookUniforms } from './uniforms';

/**
 * What a photo shows: a row of looks and the place in it. Whoever moves the place says where the picture shall go, and
 * the picture follows softly in its own time: beside a slow finger it is right there, and past ten recipes in one flick
 * it glides to the last one instead of flickering through all of them. All of it lives on the UI thread.
 */
export interface Looks {
  table: SharedValue<number[][]>;
  position: SharedValue<number>;
  /** Counts the rows shown so far: whoever moves the position can see whether the row is still theirs. */
  row: SharedValue<number>;
  /** The look on the screen at this very moment. */
  shown: SharedValue<number[]>;
}

/** Within this time (ms) the picture goes two thirds of the way. */
const SOFTNESS = 120;
/** The clock of a change stops by itself; nothing on the way takes this long. */
const LONGEST = 600_000;
const STANDS = -1;

/** One look for each recipe. Without any the photo is still a photo, as the camera makes it by itself. */
const rowsOf = (settings: readonly RecipeSettings[]): number[][] =>
  (settings.length > 0 ? settings : [DEFAULT_SETTINGS]).map(lookUniforms);

export function useLooks(settings: readonly RecipeSettings[], at: number): Looks {
  const [first] = useState(() => rowsOf(settings));
  const table = useSharedValue(first);
  const position = useSharedValue(at);
  const row = useSharedValue(0);
  const [start] = useState(() => mixedAt(first, at));
  const shown = useSharedValue(start);

  const clock = useSharedValue(0);
  const seen = useSharedValue(STANDS);
  useAnimatedReaction(
    () => ({ now: clock.value, aim: mixedAt(table.value, position.value) }),
    ({ now, aim }) => {
      if (seen.value === STANDS) {
        if (shown.value === aim || approach(shown.value, aim, 0, SOFTNESS) === aim) return;
        seen.value = 0;
        clock.value = 0;
        clock.value = withTiming(LONGEST, {
          duration: LONGEST,
          easing: Easing.linear,
          // A soft change of light is no motion.
          reduceMotion: ReduceMotion.Never,
        });
        return;
      }
      // The finger and the clock both come by in one frame; the picture takes one step.
      const passed = now - seen.value;
      if (passed <= 0) return;
      seen.value = now;
      const next = approach(shown.value, aim, passed, SOFTNESS);
      shown.value = next;
      if (next !== aim) return;
      cancelAnimation(clock);
      seen.value = STANDS;
    },
  );
  return { table, position, row, shown };
}

/** Another row of looks; the picture goes there from what it shows now. */
export function layOut({ table, position, row }: Looks, looks: number[][], at: number): void {
  'worklet';
  cancelAnimation(position);
  table.value = looks;
  position.value = at;
  row.value += 1;
}

/** Another row of looks, there at once: for changes nobody watches. */
export function showLooks(looks: Looks, settings: readonly RecipeSettings[], at: number): void {
  scheduleOnUI((rows: number[][]) => {
    'worklet';
    layOut(looks, rows, at);
    looks.shown.value = mixedAt(rows, at);
  }, rowsOf(settings));
}

/** From what can be seen now to one look, softly. */
export function fadeToLook(looks: Looks, settings: RecipeSettings): void {
  scheduleOnUI(layOut, looks, [lookUniforms(settings)], 0);
}
