import { StyleSheet, View } from 'react-native';
import type { Control } from '../core/instrument';
import { useStrings } from '../state/library';
import type { InstrumentSize } from './layout';

const STRIP = 12;

/** Every setting by its name for whoever listens to the screen, each one swipe apart and turned where it stands. */
export function Voices({
  controls,
  index,
  size,
  onAdjust,
}: {
  controls: readonly Control[];
  index: number;
  size: InstrumentSize;
  onAdjust: (row: number, by: 1 | -1, upright?: boolean) => void;
}) {
  const t = useStrings();
  // A plane has the place of its neighbours too. They keep a narrow strip each, to be found by swiping.
  const alone = controls[index]?.kind === 'plane';
  const top = (alone ? size.lifted : size.chosen) - size.spacing / 2;
  const bottom = alone ? size.height - STRIP : top + size.spacing + size.band;
  return controls.map((control, row) => {
    const [from, to, rank, many] =
      row < index
        ? [0, top, row, index]
        : row === index
          ? [top, bottom, 0, 1]
          : [bottom, size.height, row - index - 1, controls.length - index - 1];
    const [, , above, below] = control.kind === 'plane' ? t.values.ends[control.id] : [];
    return (
      <View
        key={control.id}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={control.label}
        accessibilityValue={{ text: control.value }}
        accessibilityState={{ selected: row === index }}
        accessibilityActions={[
          { name: 'increment' },
          { name: 'decrement' },
          ...(control.kind === 'plane'
            ? [
                { name: 'up', label: above },
                { name: 'down', label: below },
              ]
            : []),
        ]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          const by = actionName === 'increment' || actionName === 'up' ? 1 : -1;
          onAdjust(row, by, actionName === 'up' || actionName === 'down');
        }}
        style={[styles.voice, { top: from + ((to - from) * rank) / many, height: (to - from) / many }]}
      />
    );
  });
}

const styles = StyleSheet.create({ voice: { position: 'absolute', left: 0, right: 0 } });
