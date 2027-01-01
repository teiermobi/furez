import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { COLOR, FADE_MS, MARGIN, useAccent } from './theme';

/** How far something is, from 0 to 1: a thin line that fills. */
export function Progress({ share, label }: { share: number; label: string }) {
  const accent = useAccent();
  const filled = useSharedValue(share);
  useEffect(() => {
    filled.value = withTiming(share, { duration: FADE_MS });
  }, [share, filled]);
  const style = useAnimatedStyle(() => ({ width: `${filled.value * 100}%` }));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.floor(share * 100) }}
      style={styles.track}
    >
      <Animated.View style={[styles.filled, { backgroundColor: accent }, style]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 4,
    borderRadius: 2,
    marginHorizontal: MARGIN,
    marginVertical: 15,
    backgroundColor: COLOR.line,
  },
  filled: { height: 4, borderRadius: 2 },
});
