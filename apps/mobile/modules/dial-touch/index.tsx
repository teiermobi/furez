import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

interface DialTouch {
  /** A finger is coming: the first tick shall not be late. */
  prepare(): void;
  tick(): void;
}

interface Edges {
  /** Points from the middle, rising. */
  distances: number[];
  /** How much is seen there, 0 to 1. */
  strengths: number[];
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

/** ios/DialTouchModule.swift. Null where the module does not exist yet: on Android, which then has no ticks. */
const native = requireOptionalNativeModule<DialTouch>('DialTouch');
const NativeEdges = native && requireNativeView<Edges>('DialTouch');

export const prepareTicks = (): void => native?.prepare();
export const tick = (): void => native?.tick();

/** Shows its content whole in the middle and lets it fade towards top and bottom. */
export function SoftEdges({ distances, strengths, style, children }: Edges) {
  if (!NativeEdges) return <View style={style}>{children}</View>;
  return (
    <NativeEdges distances={distances} strengths={strengths} style={style}>
      {children}
    </NativeEdges>
  );
}
