import type { RecipeSettings } from '@frs/domain';
import { useMemo, useState } from 'react';
import {
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { DETENT } from '../core/dial';
import { passage, roomFor, settled, wayTo, type Going, type Passage, type Way } from '../core/wipe';
import type { Seen, Shows } from './looks';
import { rowsOf } from './uniforms';

/** All recipes on one photo, and the place on the way through them (core/wipe.ts). All of it lives on the UI thread. */
export interface Wipe extends Shows {
  table: SharedValue<number[][]>;
  position: SharedValue<number>;
  aim: SharedValue<number>;
  way: SharedValue<Way>;
  /** The two recipes that are seen, and how much of each. */
  between: SharedValue<Passage>;
}

/** The spring takes a flick over at its own speed, up to where it would swing beyond the recipe. */
const TAKES_OVER = Math.sqrt(DETENT.stiffness);

export function useWipe(settings: readonly RecipeSettings[], at: number): Wipe {
  const [first] = useState(() => rowsOf(settings));
  const table = useSharedValue(first);
  const position = useSharedValue(at);
  const aim = useSharedValue(at);
  const way = useSharedValue<Way>(null);
  const between = useDerivedValue(() => passage(position.value, way.value, table.value.length));
  const seen = useDerivedValue((): Seen => {
    const { left, right, part } = between.value;
    const here = table.value[left] ?? [];
    return { left: here, right: table.value[right] ?? here, part };
  });
  return useMemo(
    () => ({ table, position, aim, way, between, seen }),
    [table, position, aim, way, between, seen],
  );
}

function put({ position, aim, way }: Wipe, going: Going): void {
  'worklet';
  way.value = going.way;
  position.value = going.position;
  aim.value = going.aim;
}

/** To a place of the way, in `perSecond` recipes at first. Once there, every recipe stands in its own place again. */
export function goTo({ position, aim, way }: Wipe, place: number, perSecond = 0): void {
  'worklet';
  const far = place - position.value;
  const fastest = TAKES_OVER * Math.abs(far);
  aim.value = place;
  position.value = withSpring(
    place,
    { ...DETENT, velocity: Math.max(-fastest, Math.min(fastest, far * perSecond > 0 ? perSecond : 0)) },
    (finished) => {
      if (!finished || way.value === null) return;
      const index = settled(place, way.value);
      way.value = null;
      position.value = index;
      aim.value = index;
    },
  );
}

/** To a recipe, however far away: in one wipe. */
export function goToRecipe(wipe: Wipe, index: number): void {
  'worklet';
  const going = wayTo(index, wipe.position.value, wipe.way.value, wipe.table.value.length);
  cancelAnimation(wipe.position);
  put(wipe, going);
  goTo(wipe, going.aim);
}

/** A finger takes hold of the photo, wherever it is just now. */
export function hold(wipe: Wipe): void {
  'worklet';
  const { position, aim, way, table } = wipe;
  cancelAnimation(position);
  put(wipe, roomFor(position.value, aim.value, way.value, table.value.length));
}

/** Other recipes, there at once: for changes nobody watches. */
export function showRecipes(wipe: Wipe, settings: readonly RecipeSettings[], at: number): void {
  scheduleOnUI((rows: number[][]) => {
    'worklet';
    cancelAnimation(wipe.position);
    wipe.table.value = rows;
    put(wipe, { way: null, position: at, aim: at });
  }, rowsOf(settings));
}
