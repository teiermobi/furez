import { Canvas, Fill, ImageShader, Shader, Skia, type SkImage } from '@shopify/react-native-skia';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { PaintsAgain } from '../../modules/dial-touch';
import { wrap } from '../core/scenes';
import { useApp } from '../state/library';
import { COLOR } from '../ui/theme';
import type { Shows } from './looks';
import { usePictures, type Pictures, type Size } from './photos';
import { LOOK_SHADER } from './shader';
import { useStage, type Stage } from './stage';
import { NO_EDGE } from './uniforms';

const EFFECT = Skia.RuntimeEffect.Make(LOOK_SHADER);
const PHOTO_FADE_MS = 420;

/** On this part of the way in from the side the edge appears, and goes again on the other side. */
const COMES = 0.05;

/** The chosen scene as the recipes would show it, `size` points large. */
export function LookPhoto({
  looks,
  size,
  stage,
  plain,
  style,
  label,
}: {
  looks: Shows;
  size: Size;
  /** Where the scene can be changed. */
  stage?: Stage;
  /** 1 is the photo without the recipe. */
  plain?: SharedValue<number>;
  style?: StyleProp<ViewStyle>;
  label?: string;
}) {
  const still = useStage();
  const { ids, centre, turn, at } = stage ?? still;
  const own = useApp((state) => state.preferences.ownPhoto);
  const pictures = usePictures(ids, size, at);
  // Only a photo that takes the place of another one fades in. The first is there with the page.
  const key = pictures.ready[at] ? (own ?? '') : undefined;
  const [first] = useState(key);
  return (
    <View
      style={[styles.frame, size, style]}
      accessible={label !== undefined}
      accessibilityRole={label === undefined ? undefined : 'image'}
      accessibilityLabel={label}
    >
      {key !== undefined && (
        <Animated.View
          key={key}
          entering={key === first ? undefined : FadeIn.duration(PHOTO_FADE_MS)}
          exiting={FadeOut.duration(PHOTO_FADE_MS).delay(PHOTO_FADE_MS / 2)}
          style={StyleSheet.absoluteFill}
        >
          <Developed
            images={pictures.images}
            size={size}
            looks={looks}
            centre={centre}
            turn={turn}
            plain={plain}
          />
        </Animated.View>
      )}
    </View>
  );
}

function Developed({
  images,
  size: { width, height },
  looks: { seen },
  centre,
  turn,
  plain,
}: {
  images: Pictures['images'];
  size: Size;
  looks: Shows;
  centre: SharedValue<number>;
  turn: SharedValue<number>;
  plain: SharedValue<number> | undefined;
}) {
  // All three are in the canvas at any time: the neighbours wait on the graphics chip before a finger asks for them.
  const before = useDerivedValue(() => images[wrap(centre.value - 1, images.length)] ?? null);
  const photo = useDerivedValue(() => images[centre.value] ?? null);
  const after = useDerivedValue(() => images[wrap(centre.value + 1, images.length)] ?? null);
  const uniforms = useDerivedValue(() => {
    const { left, right, part } = seen.value;
    return {
      look: left,
      next: right,
      edge: part === 0 ? NO_EDGE : width * (1 - part),
      line: Math.min(1, part / COMES, (1 - part) / COMES),
      turn: turn.value,
      plain: plain?.value ?? 0,
    };
  });
  const scene = (image: SharedValue<SkImage | null>) => (
    <ImageShader image={image} rect={{ x: 0, y: 0, width, height }} fit="fill" tx="clamp" ty="clamp" />
  );
  if (!EFFECT) return null;
  return (
    <PaintsAgain style={StyleSheet.absoluteFill}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Fill>
          <Shader source={EFFECT} uniforms={uniforms}>
            {scene(before)}
            {scene(photo)}
            {scene(after)}
          </Shader>
        </Fill>
      </Canvas>
    </PaintsAgain>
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
