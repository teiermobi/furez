import type { ReactNode } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Size } from '../look/photos';
import { IconButton, Press } from './Press';
import type { IconName } from './Icon';
import { homeLayout } from './layout';
import { COLOR, LARGEST_DIAL_TEXT, MARGIN, TARGET } from './theme';
import { Txt } from './Txt';

/** From the foot of the screen to the upper edge of the system's bar with the four places, with and without a line for home. */
const BAR = 83;
const BAR_WITHOUT_LINE = 49;
/** Phones with the island leave more room above the page than the time and the battery need. */
const ISLAND = { from: 55, spare: 8 };
/** Glass on a photo starts where the system's own glass bar starts. */
export const GLASS_EDGE = 21;
/** Where a message stands on every page: as far above the bar as every button. */
export const NOTICE_FOOT = BAR + MARGIN;

/** What the bar takes, before the system has said so: nothing on a page moves once it is there. */
const barOver = (bottom: number): number => (bottom > 0 ? BAR : BAR_WITHOUT_LINE);
const headUnder = (top: number): number => (top > ISLAND.from ? top - ISLAND.spare : top);

/** How large the photo of the first page will be, before any page is there. */
export function firstPhoto(): Size {
  const { top, bottom } = initialWindowMetrics?.insets ?? { top: 0, bottom: 0 };
  const window = Dimensions.get('window');
  return homeLayout(window, {
    head: headUnder(top),
    foot: barOver(bottom) + MARGIN,
    grown: Math.min(LARGEST_DIAL_TEXT, window.fontScale),
  }).photo;
}

/** The one rule for the room above and below, for every page: one line right under the time, and air over the bar. */
export function useEdges(full = false): { head: number; foot: number } {
  const { top, bottom } = useSafeAreaInsets();
  const line = initialWindowMetrics?.insets.bottom ?? 0;
  return {
    /** Where the line with the way back begins. */
    head: headUnder(top),
    /** What the last thing on a page keeps free below it. In a place of the bar `bottom` counts the bar as well. */
    foot: full ? Math.max(bottom, MARGIN) : Math.max(bottom, barOver(line)) + MARGIN,
  };
}

/** The line at the top of a page: what leads away on the left, what else can be done on the right. */
export function Head({ left, middle, right }: { left?: ReactNode; middle?: ReactNode; right?: ReactNode }) {
  const { head } = useEdges();
  return (
    <View style={[styles.head, { marginTop: head }]} pointerEvents="box-none">
      {/* Both sides alike, so that the middle is in the middle. */}
      <View style={styles.side}>{left}</View>
      {middle}
      <View style={[styles.side, styles.right]}>{right}</View>
    </View>
  );
}

export function HeadWord({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Press accessibilityLabel={text} onPress={onPress} style={styles.word}>
      <Txt color={COLOR.dim} numberOfLines={1}>
        {text}
      </Txt>
    </Press>
  );
}

/** A sign whose stroke, not its touch area, stands on the margin. */
export function HeadIcon({
  icon,
  label,
  onPress,
}: {
  icon: Extract<IconName, 'back' | 'close' | 'more' | 'undo'>;
  label: string;
  onPress: () => void;
}) {
  return (
    <View style={styles[icon]}>
      <IconButton icon={icon} label={label} onPress={onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Lists run out right under it, and must not take its touches.
  head: { height: TARGET, marginBottom: 4, flexDirection: 'row', alignItems: 'center', zIndex: 1 },
  side: { flex: 1, minWidth: 58, flexDirection: 'row' },
  right: { justifyContent: 'flex-end' },
  word: { minHeight: TARGET, justifyContent: 'center', paddingHorizontal: MARGIN },
  back: { marginLeft: MARGIN - 17 },
  close: { marginRight: MARGIN - 15 },
  more: { marginRight: MARGIN - 14 },
  undo: { marginRight: 2 },
});
