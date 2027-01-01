import type { RecipeSettings } from '@frs/domain';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { signatureOf } from '../core/signature';

const COLOUR = 18;
/** As wide as all of them together. */
export const COLOURS = 6 * COLOUR;

/** What a recipe makes of six colours everybody knows. */
export function Colours({ settings }: { settings: RecipeSettings }) {
  const colours = useMemo(() => signatureOf(settings), [settings]);
  return (
    <View style={styles.colours} pointerEvents="none">
      {colours.map((backgroundColor, at) => (
        <View key={at} style={[styles.colour, { backgroundColor }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  colours: {
    flexDirection: 'row',
    overflow: 'hidden',
    height: 24,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  colour: { width: COLOUR },
});
