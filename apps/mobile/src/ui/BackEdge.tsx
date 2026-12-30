import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { TARGET } from './theme';

/** Everything that goes sideways begins beside this strip. */
export const EDGE = 24;
/** The system takes a finger from the very edge and shows the way back under it. It goes first. */
const LATER = 18;
const FAR_ENOUGH = 48;

/** The left edge of a page, under its head. */
export function Edge({ gesture, top }: { gesture: PanGesture; top: number }) {
  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.edge, { top: top + TARGET }]} collapsable={false} />
    </GestureDetector>
  );
}

/** The system's own way back begins only at the very edge. A finger is wider than that. */
export function BackEdge({ onBack, top }: { onBack: () => void; top: number }) {
  const from = useSharedValue(0);
  const gone = useSharedValue(false);
  // From where the finger came down: a hard flick can be over with the first report.
  const goes = (x: number): void => {
    'worklet';
    if (gone.value || x - from.value < FAR_ENOUGH) return;
    gone.value = true;
    scheduleOnRN(onBack);
  };
  const gesture = usePanGesture({
    activeOffsetX: LATER,
    failOffsetY: [-24, 24],
    onBegin: ({ absoluteX }) => {
      'worklet';
      from.value = absoluteX;
      gone.value = false;
    },
    onActivate: ({ absoluteX }) => {
      'worklet';
      goes(absoluteX);
    },
    onUpdate: ({ absoluteX }) => {
      'worklet';
      goes(absoluteX);
    },
  });
  return <Edge gesture={gesture} top={top} />;
}

const styles = StyleSheet.create({
  edge: { position: 'absolute', left: 0, bottom: 0, width: EDGE },
});
