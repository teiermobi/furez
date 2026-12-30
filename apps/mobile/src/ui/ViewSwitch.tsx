import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import type { ViewId } from '../core/stores';
import { otherView } from '../core/views';
import { useStrings } from '../state/library';
import { Glass } from './Glass';
import { Icon } from './Icon';
import { Press } from './Press';
import { TARGET } from './theme';

const DIMMED = 0.36;
const SIGN = 50;

/**
 * Between the photo and the list. Both signs are one button: a second tap in the same place leads back. The bright one
 * is the view that is seen; `part` goes from the photo (0) to the list (1), together with the page.
 */
export function ViewSwitch({
  view,
  part,
  onChange,
}: {
  view: ViewId;
  part: SharedValue<number>;
  onChange: (view: ViewId) => void;
}) {
  const t = useStrings();
  const photo = useAnimatedStyle(() => ({ opacity: 1 - (1 - DIMMED) * part.value }));
  const list = useAnimatedStyle(() => ({ opacity: DIMMED + (1 - DIMMED) * part.value }));
  return (
    <Glass>
      <Press
        accessibilityLabel={t.home.view}
        accessibilityValue={{ text: t.home.views[view] }}
        accessibilityHint={t.home.viewHint}
        onPress={() => {
          onChange(otherView(view));
        }}
        hitSlop={6}
        style={styles.signs}
      >
        <Animated.View style={[styles.sign, photo]}>
          <Icon name="view" size={23} line={1.7} />
        </Animated.View>
        <Animated.View style={[styles.sign, list]}>
          <Icon name="list" size={23} line={1.7} />
        </Animated.View>
      </Press>
    </Glass>
  );
}

const styles = StyleSheet.create({
  signs: { height: TARGET, flexDirection: 'row', paddingHorizontal: 5 },
  sign: { width: SIGN, height: TARGET, alignItems: 'center', justifyContent: 'center' },
});
