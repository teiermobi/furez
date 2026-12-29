import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hush, useApp } from '../state/library';
import { Press } from './Press';
import { COLOR, FADE_MS, useAccent } from './theme';
import { Txt } from './Txt';

/** What just happened, and the way back. Leaves by itself. */
export function NoticeBar() {
  const notice = useApp((state) => state.notice);
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  if (!notice) return null;
  const { text, action } = notice;
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS)}
      pointerEvents="box-none"
      style={[styles.place, { bottom: insets.bottom + 76 }]}
    >
      <View style={styles.bar} accessibilityLiveRegion="polite">
        <Txt kind="body" color={COLOR.chalk} style={styles.text}>
          {text}
        </Txt>
        {action && (
          <Press
            accessibilityLabel={action.label}
            onPress={() => {
              hush();
              action.run();
            }}
            style={styles.action}
          >
            <Txt kind="body" color={accent}>
              {action.label}
            </Txt>
          </Press>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: 16, right: 16 },
  bar: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLOR.raised,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLOR.lineStrong,
    paddingLeft: 18,
  },
  text: { flex: 1, paddingVertical: 12 },
  action: { minHeight: 54, justifyContent: 'center', paddingHorizontal: 18 },
});
