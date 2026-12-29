import type { RecipeSettings } from '@frs/domain';
import { Canvas, Fill, ImageShader, Shader, Skia } from '@shopify/react-native-skia';
import { useMemo, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { blendAt } from '../core/dial';
import { COLOR } from '../ui/theme';
import { cover } from './cover';
import { usePhoto, type Photo } from './photos';
import { LOOK_SHADER } from './shader';
import { LOOK_SIZE, lookUniforms } from './uniforms';

const EFFECT = Skia.RuntimeEffect.Make(LOOK_SHADER);
const NOTHING = Array.from({ length: LOOK_SIZE }, () => 0);
const PHOTO_FADE_MS = 420;

/**
 * The sample photo as the recipes would show it. `position` is the one of the dial: between two names the picture lies
 * between their two looks, so it turns with the finger.
 */
export function LookPhoto({
  looks,
  position,
  light = 1,
  style,
  label,
}: {
  looks: readonly RecipeSettings[];
  position: SharedValue<number>;
  /** 1 is the photo as it is; less keeps writing on it readable. */
  light?: number;
  style?: StyleProp<ViewStyle>;
  label?: string;
}) {
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const photo = usePhoto();
  return (
    <View
      style={[styles.frame, style]}
      onLayout={({ nativeEvent: { layout } }) => {
        setFrame({ width: layout.width, height: layout.height });
      }}
      accessible={label !== undefined}
      accessibilityRole={label === undefined ? undefined : 'image'}
      accessibilityLabel={label}
    >
      {photo && frame.width > 0 && (
        <Animated.View
          key={photo.key}
          entering={FadeIn.duration(PHOTO_FADE_MS)}
          exiting={FadeOut.duration(PHOTO_FADE_MS)}
          style={StyleSheet.absoluteFill}
        >
          <Developed photo={photo} frame={frame} looks={looks} position={position} light={light} />
        </Animated.View>
      )}
    </View>
  );
}

function Developed({
  photo,
  frame,
  looks,
  position,
  light,
}: {
  photo: Photo;
  frame: { width: number; height: number };
  looks: readonly RecipeSettings[];
  position: SharedValue<number>;
  light: number;
}) {
  const table = useMemo(() => looks.map(lookUniforms), [looks]);
  const uniforms = useDerivedValue(() => {
    const { from, to, amount } = blendAt(position.value, table.length);
    return { lookA: table[from] ?? NOTHING, lookB: table[to] ?? NOTHING, amount, light, origin: [0, 0] };
  }, [table, light]);
  const { image, focus } = photo;
  const rect = useMemo(
    () => cover({ width: image.width(), height: image.height() }, frame, focus),
    [image, focus, frame],
  );
  if (!EFFECT) return null;
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Fill>
        <Shader source={EFFECT} uniforms={uniforms}>
          <ImageShader image={image} rect={rect} fit="fill" tx="clamp" ty="clamp" />
        </Shader>
      </Fill>
    </Canvas>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: COLOR.black },
});
