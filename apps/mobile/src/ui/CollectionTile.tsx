import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useStrings } from '../state/library';
import { GLASS_EDGE } from './Head';
import { Icon } from './Icon';
import { Press } from './Press';
import { COLOR, CORNER, LARGEST_DIAL_TEXT, useAccent } from './theme';
import { Txt } from './Txt';

const WIDTH = 84;
/** What the row of the recipes leaves free beside itself. */
export const COLLECTION_ROOM = GLASS_EDGE + WIDTH + 8;

export const openCollection = (): void => {
  router.push('/collection');
};

/** More recipes, beside one's own: always in sight, and named like the places in the bar below. */
export function CollectionTile({ height, news }: { height: number; news: boolean }) {
  const t = useStrings().collection;
  const accent = useAccent();
  return (
    <Press
      accessibilityLabel={news ? `${t.title}, ${t.news}` : t.title}
      onPress={openCollection}
      style={[styles.tile, { height }]}
    >
      <Icon name="collection" size={24} />
      <Txt kind="tab" color={COLOR.chalk} numberOfLines={1} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
        {t.title}
      </Txt>
      {news && <View style={[styles.news, { backgroundColor: accent }]} />}
    </Press>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: CORNER.tile,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLOR.line,
    backgroundColor: COLOR.surface,
  },
  news: { position: 'absolute', top: 10, right: 12, width: 6, height: 6, borderRadius: 3 },
});
