import type { RecipeSettings } from '@frs/domain';
import { useCallback, useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { layOut, type Looks } from '../look/looks';
import { rowsOf } from '../look/uniforms';
import { Dial, SMALL_DIAL, type DialName } from './Dial';
import { showLive } from './live';

/** One of many under its row: the dial of the camera, small. The photo above turns with it. */
export function Wheel({
  label,
  names,
  settings,
  at,
  looks,
  onRest,
}: {
  label: string;
  names: readonly DialName[];
  /** What each of the names makes of the photo. */
  settings: readonly RecipeSettings[];
  at: number;
  looks: Looks;
  onRest: (index: number) => void;
}) {
  const place = useSharedValue(at);
  /** The row of looks this wheel laid out. Once someone else changes the photo, the wheel no longer moves it. */
  const mine = useSharedValue(-1);
  const rows = useMemo(() => rowsOf(settings), [settings]);
  const grab = useCallback((): void => {
    scheduleOnUI(() => {
      'worklet';
      if (mine.value === looks.row.value) return;
      layOut(looks, rows, place.value);
      mine.value = looks.row.value;
    });
  }, [rows, looks, place, mine]);
  useAnimatedReaction(
    () => place.value,
    (now) => {
      if (mine.value === looks.row.value) looks.position.value = now;
    },
    [looks],
  );
  const turn = useCallback(
    (index: number): void => {
      showLive(settings[index]);
    },
    [settings],
  );
  useEffect(
    () => () => {
      showLive(undefined);
    },
    [at],
  );
  return (
    <View style={{ height: SMALL_DIAL, marginBottom: 12 }}>
      <Dial
        small
        names={names}
        position={place}
        at={at}
        height={SMALL_DIAL}
        label={label}
        onRest={onRest}
        onGrab={grab}
        onTurn={turn}
      />
    </View>
  );
}
