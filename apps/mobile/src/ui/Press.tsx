import type { ReactNode, Ref } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewInstance,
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
}: Omit<PressableProps, 'style' | 'children'> & {
  ref?: Ref<ViewInstance> | undefined;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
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

/**
 * One button per page is light: what the page is for. `line` is for ending something, and whatever else can be done
 * stands beside it as plain words.
 */
export function Button({
  label,
  onPress,
  kind = 'main',
  disabled = false,
  onPhoto = false,
}: {
  label: string;
  onPress: () => void;
  kind?: 'main' | 'line' | 'quiet';
  disabled?: boolean;
  /** Stands on a photo: the words get the same help as all writing there. */
  onPhoto?: boolean;
}) {
  return (
    <Press
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={kind === 'quiet' ? styles.quiet : [styles.button, styles[kind]]}
    >
      <Txt
        kind="row"
        color={kind === 'main' ? COLOR.black : kind === 'line' || onPhoto ? COLOR.chalk : COLOR.plain}
        style={[styles.label, onPhoto && kind !== 'main' && ON_PHOTO]}
      >
        {label}
      </Txt>
    </Press>
  );
}

/** The accent mark of the camera: a short upright line in front of what is chosen. */
export function Mark({ height = 24, visible = true }: { height?: number; visible?: boolean }) {
  const accent = useAccent();
  return <View style={[styles.mark, { height, backgroundColor: visible ? accent : 'transparent' }]} />;
}

const styles = StyleSheet.create({
  mark: { width: 2.5, borderRadius: 1.25 },
  icon: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  button: {
    minHeight: 56,
    borderRadius: 28,
    paddingHorizontal: 20,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  main: { backgroundColor: COLOR.chalk },
  line: { borderWidth: 1, borderColor: COLOR.lineStrong },
  quiet: { minHeight: 48, paddingHorizontal: 20, paddingVertical: 10, justifyContent: 'center' },
  label: { textAlign: 'center' },
});
