import type { RecipeSettings } from '@frs/domain';
import { useState, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { PhotoId } from '../core/stores';
import { THUMB, useThumb } from '../look/thumbs';
import { Mark, Press } from './Press';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, MARGIN } from './theme';
import { Txt } from './Txt';

/** From one recipe to the next. */
export const ROW = THUMB.height + 18;

/** A recipe in a list: its photo, its name, and a line about it. */
export function PhotoRow({
  scene,
  settings,
  marked,
  name,
  beside,
  line,
  lines = 1,
  label,
  selected,
  onPress,
}: {
  scene: PhotoId;
  settings: RecipeSettings;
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
}) {
  const uri = useThumb(scene, settings);
  // Whoever scrolls back finds the pictures there.
  const [known] = useState(uri !== undefined);
  return (
    <Press
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={[styles.row, marked === undefined && styles.unmarked]}
    >
      {/* In the same place as on the photo. */}
      {marked !== undefined && <Mark height={32} visible={marked} />}
      <View style={[styles.photo, marked !== undefined && styles.afterMark]}>
        {uri !== undefined && (
          <Animated.View entering={known ? undefined : FadeIn.duration(FADE_MS)}>
            <Image source={{ uri }} style={THUMB} fadeDuration={0} />
          </Animated.View>
        )}
      </View>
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
  photo: { ...THUMB, marginRight: 18, backgroundColor: COLOR.raised, overflow: 'hidden' },
  afterMark: { marginLeft: 13.5 },
  words: { flex: 1 },
  first: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flexShrink: 1, fontSize: 20.5, lineHeight: 27 },
});
