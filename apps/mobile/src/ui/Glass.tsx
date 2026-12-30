import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';
import { COLOR, LARGEST_DIAL_TEXT, TARGET, useAccent } from './theme';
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

/** The material of the system's own bars, for the few controls that float over a photo. */
export function Glass({ children }: { children: ReactNode }) {
  return useGlass() ? (
    <GlassView isInteractive colorScheme="dark" tintColor={SHADE} style={styles.whole}>
      {children}
    </GlassView>
  ) : (
    <View style={[styles.whole, styles.solid]}>{children}</View>
  );
}

/** One of them: a sign, or plain words. */
export function GlassButton({
  icon,
  words,
  label,
  news = false,
  narrow = false,
  onPress,
}: {
  icon?: IconName;
  words?: string;
  /** What VoiceOver says. */
  label: string;
  /** Something new lies behind it. */
  news?: boolean;
  /** Three of them stand beside each other on a small phone. */
  narrow?: boolean;
  onPress: () => void;
}) {
  const accent = useAccent();
  const shape = words === undefined ? styles.round : styles.long;
  return (
    <Glass>
      <Press
        accessibilityLabel={label}
        onPress={onPress}
        hitSlop={6}
        style={[styles.fill, shape, narrow && words !== undefined && styles.narrow]}
      >
        {icon && <Icon name={icon} size={words === undefined ? 22 : 19} color={COLOR.chalk} line={1.8} />}
        {words !== undefined && (
          <Txt color={COLOR.chalk} numberOfLines={1} maxFontSizeMultiplier={narrow ? 1 : LARGEST_DIAL_TEXT}>
            {words}
          </Txt>
        )}
        {news && <View style={[styles.news, { backgroundColor: accent }]} />}
      </Press>
    </Glass>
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
  narrow: { paddingHorizontal: 13 },
  news: { position: 'absolute', top: 11, right: 8, width: 6, height: 6, borderRadius: 3 },
});
