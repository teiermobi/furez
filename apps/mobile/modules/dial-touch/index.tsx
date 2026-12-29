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
  /** For a dial: points from the middle, rising. */
  distances?: number[];
  /** How much is seen there, 0 to 1. */
  strengths?: number[];
  /** For a list instead: so many points fade at the top and at the bottom. */
  ends?: [top: number, bottom: number];
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

interface Axes {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

/** ios/DialTouchModule.swift. Null where the module does not exist yet: on Android, which then has no ticks. */
const native = requireOptionalNativeModule<DialTouch>('DialTouch');
const NativeEdges = native && requireNativeView<Edges>('DialTouch');
const NativeAxes = native && requireNativeView<Axes>('DialTouch', 'DialAxes');

/** A dial that a finger stopped between two stops goes on to the nearer one by itself, once the finger has left it. */
export const RESTS_BY_ITSELF = native !== null;

export const prepareTicks = (): void => native?.prepare();
export const tick = (): void => native?.tick();
export const firmTick = (): void => native?.firmTick();

/** Lets its content fade towards top and bottom. */
export function SoftEdges({ children, ...edges }: Edges) {
  if (!NativeEdges) return <View style={edges.style}>{children}</View>;
  return <NativeEdges {...edges}>{children}</NativeEdges>;
}

/** Around a list with another one across it: a finger turns either of them, never the one it did not mean. */
export function DialAxes({ children, ...axes }: Axes) {
  if (!NativeAxes) return <View style={axes.style}>{children}</View>;
  return <NativeAxes {...axes}>{children}</NativeAxes>;
}
