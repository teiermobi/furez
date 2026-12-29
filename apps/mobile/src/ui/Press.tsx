import type { ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Icon, type IconName } from './Icon';
import { COLOR, ON_PHOTO, TARGET, useAccent } from './theme';
import { Txt } from './Txt';

/** Everything that can be tapped: it gives way a little, without moving. */
export function Press({
  style,
  disabled,
  children,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      {...rest}
      style={({ pressed }) => [style, { opacity: disabled ? 0.4 : pressed ? 0.55 : 1 }]}
    >
      {children}
    </Pressable>
  );
}

export function IconButton({
  icon,
  label,
  color,
  onPress,
  size = 24,
}: {
  icon: IconName;
  label: string;
  color?: string;
  onPress: () => void;
  size?: number;
}) {
  return (
    <Press accessibilityLabel={label} onPress={onPress} hitSlop={6} style={styles.icon}>
      <Icon name={icon} size={size} color={color ?? COLOR.chalk} />
    </Press>
  );
}

/** One button per screen carries the accent; whatever else can be done stands beside it as plain words. */
export function Button({
  label,
  onPress,
  quiet = false,
  disabled = false,
  onPhoto = false,
}: {
  label: string;
  onPress: () => void;
  quiet?: boolean;
  disabled?: boolean;
  /** Stands on a photo: the words get the same help as all writing there. */
  onPhoto?: boolean;
}) {
  const accent = useAccent();
  return (
    <Press
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={quiet ? styles.quiet : [styles.button, { borderColor: accent }]}
    >
      <Txt
        kind="row"
        color={quiet && !onPhoto ? COLOR.plain : COLOR.chalk}
        style={[styles.label, onPhoto && ON_PHOTO]}
      >
        {label}
      </Txt>
    </Press>
  );
}

/** The accent mark of the camera: a short upright line in front of what is chosen. */
export function Mark({ height = 24, visible = true }: { height?: number; visible?: boolean }) {
  const accent = useAccent();
  return <View style={{ width: 2.5, height, backgroundColor: visible ? accent : 'transparent' }} />;
}

const styles = StyleSheet.create({
  icon: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  button: {
    minHeight: 56,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 20,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  quiet: { minHeight: 48, paddingHorizontal: 20, paddingVertical: 10, justifyContent: 'center' },
  label: { textAlign: 'center' },
});
