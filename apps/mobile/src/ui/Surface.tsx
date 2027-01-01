import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { CARD_MARGIN } from './layout';
import { COLOR, CORNER } from './theme';

/** What belongs together lies on one surface, as wide as the photo above it and as round as the system's bar below. */
export function Surface({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return <View style={[styles.surface, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  surface: {
    marginHorizontal: CARD_MARGIN,
    borderRadius: CORNER.bar,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLOR.line,
    backgroundColor: COLOR.surface,
  },
});
