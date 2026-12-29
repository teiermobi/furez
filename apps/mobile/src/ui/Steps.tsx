import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import type { BluetoothStep } from '@frs/application';
import { stepStates, type StepState } from '../core/flow';
import { useStrings } from '../state/library';
import { Icon } from './Icon';
import { Mark } from './Press';
import { COLOR, MARGIN } from './theme';
import { Txt } from './Txt';

const BREATH_MS = 1100;

/** The accent mark, breathing: something is going on. */
export function Working() {
  const light = useSharedValue(1);
  useEffect(() => {
    light.value = withRepeat(
      withTiming(0.25, { duration: BREATH_MS, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(light);
    };
  }, [light]);
  const style = useAnimatedStyle(() => ({ opacity: light.value }));
  return (
    <Animated.View style={style}>
      <Mark />
    </Animated.View>
  );
}

/** One line for something that takes a moment. */
export function WorkingLine({ text }: { text: string }) {
  return (
    <View style={styles.step} accessible accessibilityLabel={text} accessibilityLiveRegion="polite">
      <View style={styles.sign}>
        <Working />
      </View>
      <Txt kind="row">{text}</Txt>
    </View>
  );
}

/** Backup, transfer, comparison: the way every write to the camera goes. */
export function TransferSteps({ step }: { step: BluetoothStep | undefined }) {
  const t = useStrings();
  const states = stepStates(step, false);
  const line = (name: BluetoothStep, state: StepState) => (
    <View key={name} style={styles.step} accessible accessibilityState={{ selected: state === 'now' }}>
      <View style={styles.sign}>
        {state === 'done' && <Icon name="check" size={22} color={COLOR.dim} />}
        {state === 'now' && <Working />}
      </View>
      <Txt kind="row" color={state === 'now' ? COLOR.chalk : state === 'done' ? COLOR.dim : COLOR.faint}>
        {t.camera.working[name]}
      </Txt>
    </View>
  );
  return (
    <View>
      {line('backup', states.backup)}
      {line('write', states.write)}
      {line('verify', states.verify)}
      <Txt kind="small" style={styles.note}>
        {t.camera.keepOn}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  step: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: MARGIN },
  sign: { width: 34, alignItems: 'flex-start' },
  note: { paddingHorizontal: MARGIN, paddingTop: 12 },
});
