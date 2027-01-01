import type { RecipeSettings } from '@frs/domain';
import { useState } from 'react';
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { approach } from '../core/dial';
import { lookUniforms } from './uniforms';

/** What a photo shows: one look, or two with an edge between them. `part` is how much of it the right one has. */
export interface Seen {
  left: number[];
  right: number[];
  part: number;
}

/** Whatever says what a photo shows. All of it lives on the UI thread. */
export interface Shows {
  seen: SharedValue<Seen>;
}

/**
 * One look, and the soft way to another: whoever changes it says where the picture shall go, and it follows in its own
 * time. Beside a slow finger it is right there.
 */
export interface Looks extends Shows {
  aim: SharedValue<number[]>;
}

/** Within this time (ms) the picture goes two thirds of the way. */
const SOFTNESS = 120;
/** The clock of a change stops by itself; nothing on the way takes this long. */
const LONGEST = 600_000;
const STANDS = -1;

export function useLooks(settings: RecipeSettings): Looks {
  const [first] = useState(() => lookUniforms(settings));
  const aim = useSharedValue(first);
  const shown = useSharedValue(first);
  const clock = useSharedValue(0);
  const last = useSharedValue(STANDS);
  useAnimatedReaction(
    () => ({ now: clock.value, to: aim.value }),
    ({ now, to }) => {
      if (last.value === STANDS) {
        if (shown.value === to || approach(shown.value, to, 0, SOFTNESS) === to) return;
        last.value = 0;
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
      const passed = now - last.value;
      if (passed <= 0) return;
      last.value = now;
      const next = approach(shown.value, to, passed, SOFTNESS);
      shown.value = next;
      if (next !== to) return;
      cancelAnimation(clock);
      last.value = STANDS;
    },
  );
  const seen = useDerivedValue((): Seen => ({ left: shown.value, right: shown.value, part: 0 }));
  return { aim, seen };
}

/** From what can be seen now to one look, softly. */
export function fadeToLook({ aim }: Looks, settings: RecipeSettings): void {
  scheduleOnUI((look: number[]) => {
    'worklet';
    aim.value = look;
  }, lookUniforms(settings));
}
