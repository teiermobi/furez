import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useStrings } from '../state/library';
import { Glass } from './Glass';
import { GLASS_EDGE } from './Head';
import { Press } from './Press';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, useAccent } from './theme';
import { Txt } from './Txt';

const HEIGHT = 58;
/** What the line takes from the page below the head. */
export const NEWS_ROOM = HEIGHT + 14;

/** There is a new FUREZ for the camera: said on the first page, until somebody has looked at it. */
export function NewsLine({ version, top }: { version: string; top: number }) {
  const t = useStrings();
  const accent = useAccent();
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS)}
      style={[styles.place, { top }]}
    >
      <Glass>
        <Press
          accessibilityLabel={`${t.update.newsTitle(version)}. ${t.update.newsLine}`}
          onPress={() => {
            router.push('/update');
          }}
          style={styles.line}
        >
          <View style={[styles.dot, { backgroundColor: accent }]} />
          <View style={styles.words}>
            <Txt color={COLOR.chalk} numberOfLines={1} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
              {t.update.newsTitle(version)}
            </Txt>
            <Txt kind="small" color={COLOR.plain} numberOfLines={1} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
              {t.update.newsLine}
            </Txt>
          </View>
          <Txt color={accent} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
            {t.update.newsOpen}
          </Txt>
        </Press>
      </Glass>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: GLASS_EDGE, right: GLASS_EDGE },
  line: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingLeft: 20,
    paddingRight: 22,
  },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  words: { flex: 1 },
});
