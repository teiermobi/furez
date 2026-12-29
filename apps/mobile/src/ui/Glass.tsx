import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';
import { COLOR, LARGEST_DIAL_TEXT, TARGET } from './theme';
import { Txt } from './Txt';

/** Over a bright sky the system turns small glass white, and the sign on it with it. This keeps it dark everywhere. */
const SHADE = 'rgba(0,0,0,0.42)';
const HAS_GLASS = Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** Someone who turned transparency off gets a solid surface, like everyone whose system has no glass. */
function useGlass(): boolean {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    if (!HAS_GLASS) return;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setSolid);
    const change = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setSolid);
    return () => {
      change.remove();
    };
  }, []);
  return HAS_GLASS && !solid;
}

/** The few controls that float over a photo, in the material of the system's own bars: a sign, or plain words. */
export function GlassButton({
  icon,
  words,
  label,
  onPress,
}: {
  icon?: IconName;
  words?: string;
  /** What VoiceOver says. */
  label: string;
  onPress: () => void;
}) {
  const glass = useGlass();
  const shape = words === undefined ? styles.round : styles.long;
  const button = (
    <Press accessibilityLabel={label} onPress={onPress} hitSlop={6} style={[styles.fill, shape]}>
      {icon && <Icon name={icon} size={words === undefined ? 22 : 19} color={COLOR.chalk} line={1.8} />}
      {words !== undefined && (
        <Txt color={COLOR.chalk} numberOfLines={1} maxFontSizeMultiplier={LARGEST_DIAL_TEXT}>
          {words}
        </Txt>
      )}
    </Press>
  );
  return glass ? (
    <GlassView isInteractive colorScheme="dark" tintColor={SHADE} style={styles.whole}>
      {button}
    </GlassView>
  ) : (
    <View style={[styles.whole, styles.solid]}>{button}</View>
  );
}

const styles = StyleSheet.create({
  whole: { borderRadius: TARGET / 2 },
  solid: {
    backgroundColor: COLOR.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLOR.lineStrong,
  },
  fill: { height: TARGET, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  round: { width: TARGET },
  long: { paddingHorizontal: 17 },
});
