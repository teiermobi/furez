import { StyleSheet, View } from 'react-native';
import { TARGET } from './theme';

/** The time and the signs under it stay readable on a photo with a bright sky. `top` is where the last line of them begins. */
export function Sky({ top }: { top: number }) {
  return <View style={[styles.sky, { height: top + 2 * TARGET }]} pointerEvents="none" />;
}

const styles = StyleSheet.create({
  sky: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    experimental_backgroundImage: 'linear-gradient(rgba(0,0,0,0.42), rgba(0,0,0,0))',
  },
});
