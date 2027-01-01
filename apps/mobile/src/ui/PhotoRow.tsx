import type { RecipeSettings } from '@frs/domain';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { PhotoId } from '../core/stores';
import { THUMB } from '../look/thumbs';
import { Icon, type IconName } from './Icon';
import { Mark, Press } from './Press';
import { COLOR, CORNER, LARGEST_DIAL_TEXT, MARGIN } from './theme';
import { Thumb } from './Thumb';
import { Txt } from './Txt';

/** From one recipe to the next. */
export const ROW = THUMB.height + 16;

/** A recipe in a list: its photo, its name, and a line about it. What leads to other recipes has a sign for a photo. */
export function PhotoRow({
  marked,
  name,
  beside,
  line,
  lines = 1,
  label,
  selected,
  onPress,
  ...picture
}: {
  /** Leaves room for the mark, and says whether it stands here. */
  marked?: boolean;
  name: ReactNode;
  /** A small sign after the name. */
  beside?: ReactNode;
  line: string;
  /** How many lines the name and the words below it may take. */
  lines?: number;
  /** What VoiceOver says. */
  label: string;
  selected?: boolean;
  onPress: () => void;
} & ({ scene: PhotoId; settings: RecipeSettings } | { icon: IconName })) {
  const place = [styles.photo, marked !== undefined && styles.afterMark];
  return (
    <Press
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={[styles.row, marked === undefined && styles.unmarked]}
    >
      {/* In the same place as under the photo. */}
      {marked !== undefined && <Mark height={32} visible={marked} />}
      {'icon' in picture ? (
        <View style={[styles.sign, place]}>
          <Icon name={picture.icon} size={28} />
        </View>
      ) : (
        <Thumb {...picture} size={THUMB} corner={CORNER.thumb} style={place} />
      )}
      <View style={styles.words}>
        <View style={styles.first}>
          <Txt
            kind="row"
            numberOfLines={lines}
            // It is large already, and shall stay in one piece.
            maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
            style={styles.name}
          >
            {name}
          </Txt>
          {beside}
        </View>
        <Txt kind="small" numberOfLines={lines}>
          {line}
        </Txt>
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: ROW,
    // Only felt when large letters fill the row.
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: MARGIN - 3,
    paddingRight: MARGIN,
  },
  unmarked: { paddingLeft: MARGIN },
  photo: { marginRight: 18 },
  sign: {
    ...THUMB,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: CORNER.thumb,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLOR.line,
    backgroundColor: COLOR.surface,
  },
  afterMark: { marginLeft: 13.5 },
  words: { flex: 1 },
  first: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flexShrink: 1, fontSize: 20.5, lineHeight: 27 },
});
