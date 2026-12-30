import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

interface DialTouch {
  /** A finger is coming: the first tick shall not be late. */
  prepare(): void;
  tick(): void;
  /** Where nothing is changed: a little more than a tick. */
  firmTick(): void;
}

interface Edges {
  /** So many points fade at the top and at the bottom. */
  ends: [top: number, bottom: number];
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

interface Inside {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

/** ios/DialTouchModule.swift. Null where the module does not exist yet: on Android, which then has no ticks. */
const native = requireOptionalNativeModule<DialTouch>('DialTouch');
const NativeEdges = native && requireNativeView<Edges>('DialTouch');
const NativePaintsAgain = native && requireNativeView<Inside>('DialTouch', 'PaintsAgain');

export const prepareTicks = (): void => native?.prepare();
export const tick = (): void => native?.tick();
export const firmTick = (): void => native?.firmTick();

/** Lets a list fade towards its top and its bottom. */
export function SoftEdges({ children, ...edges }: Edges) {
  if (!NativeEdges) return <View style={edges.style}>{children}</View>;
  return <NativeEdges {...edges}>{children}</NativeEdges>;
}

/** Around a canvas: what changed in it while other pages lay over it is seen once it is back on the screen. */
export function PaintsAgain({ children, style }: Inside) {
  if (!NativePaintsAgain) return <View style={style}>{children}</View>;
  return <NativePaintsAgain style={style}>{children}</NativePaintsAgain>;
}
