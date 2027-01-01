import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { hush, useApp } from '../state/library';
import { GLASS_EDGE, NOTICE_FOOT } from './Head';
import { Press } from './Press';
import { COLOR, CORNER, FADE_MS, useAccent } from './theme';
import { Txt } from './Txt';

/** What just happened, and the way back. Leaves by itself. */
export function NoticeBar() {
  const notice = useApp((state) => state.notice);
  const accent = useAccent();
  if (!notice) return null;
  const { text, action } = notice;
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS)}
      pointerEvents="box-none"
      style={styles.place}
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
  place: { position: 'absolute', left: GLASS_EDGE, right: GLASS_EDGE, bottom: NOTICE_FOOT },
  bar: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLOR.raised,
    borderRadius: CORNER.bar,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLOR.lineStrong,
    paddingLeft: 22,
  },
  text: { flex: 1, paddingVertical: 12 },
  action: { minHeight: 54, justifyContent: 'center', paddingHorizontal: 22 },
});
