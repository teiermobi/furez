import { Canvas, Fill, ImageShader, Shader, Skia } from '@shopify/react-native-skia';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { COLOR } from '../ui/theme';
import type { Looks } from './looks';
import { printOf, usePhoto, type Print, type Size } from './photos';
import { LOOK_SHADER } from './shader';

const EFFECT = Skia.RuntimeEffect.Make(LOOK_SHADER);
const PHOTO_FADE_MS = 420;

/** The sample photo as the recipes would show it, `size` points large. */
export function LookPhoto({
  looks,
  size,
  light,
  style,
  label,
}: {
  looks: Looks;
  size: Size;
  /** 1 is the photo as it is; less keeps writing on it readable. */
  light?: SharedValue<number>;
  style?: StyleProp<ViewStyle>;
  label?: string;
}) {
  const photo = usePhoto();
  const print = photo && printOf(photo, size);
  // Only a photo that takes the place of another one fades in. The first is there with the page.
  const [first] = useState(print?.key);
  return (
    <View
      style={[styles.frame, size, style]}
      accessible={label !== undefined}
      accessibilityRole={label === undefined ? undefined : 'image'}
      accessibilityLabel={label}
    >
      {print && (
        <Animated.View
          key={print.key}
          entering={print.key === first ? undefined : FadeIn.duration(PHOTO_FADE_MS)}
          exiting={FadeOut.duration(PHOTO_FADE_MS).delay(PHOTO_FADE_MS / 2)}
          style={StyleSheet.absoluteFill}
        >
          <Developed print={print} size={size} looks={looks} light={light} />
        </Animated.View>
      )}
    </View>
  );
}

function Developed({
  print,
  size: { width, height },
  looks: { shown },
  light,
}: {
  print: Print;
  size: Size;
  looks: Looks;
  light: SharedValue<number> | undefined;
}) {
  const uniforms = useDerivedValue(() => ({ look: shown.value, light: light?.value ?? 1 }));
  if (!EFFECT) return null;
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Fill>
        <Shader source={EFFECT} uniforms={uniforms}>
          <ImageShader
            image={print.image}
            rect={{ x: 0, y: 0, width, height }}
            fit="fill"
            tx="clamp"
            ty="clamp"
          />
        </Shader>
      </Fill>
    </Canvas>
  );
}

/** Calls once a canvas put on screen now has surely been drawn. */
export function useDrawn(ready: boolean, then: () => void): void {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    requestAnimationFrame(() => requestAnimationFrame(then));
  }, [ready, then]);
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: COLOR.black },
});
