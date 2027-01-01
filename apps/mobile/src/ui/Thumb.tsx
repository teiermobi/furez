import type { RecipeSettings } from '@frs/domain';
import { useState } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { PhotoId } from '../core/stores';
import type { Size } from '../look/photos';
import { useThumb } from '../look/thumbs';
import { COLOR, FADE_MS } from './theme';

/** A scene as a recipe shows it, small and round. Another one fades in over the one before. */
export function Thumb({
  scene,
  settings,
  size,
  corner,
  style,
}: {
  scene: PhotoId;
  settings: RecipeSettings;
  size: Size;
  corner: number;
  style?: StyleProp<ViewStyle>;
}) {
  const uri = useThumb(scene, settings, size);
  // Whoever scrolls back finds the pictures there.
  const [pictures, setPictures] = useState(uri === undefined ? [] : [uri]);
  if (uri !== undefined && uri !== pictures.at(-1)) setPictures([...pictures.slice(-1), uri]);
  const [first] = useState(uri);
  return (
    <View style={[styles.frame, size, { borderRadius: corner }, style]}>
      {/* The one before stays below, so that nothing of the page shines through. */}
      {pictures.map((picture) => (
        <Animated.View
          key={picture}
          entering={picture === first ? undefined : FadeIn.duration(FADE_MS)}
          style={StyleSheet.absoluteFill}
        >
          <Image source={{ uri: picture }} style={styles.whole} fadeDuration={0} />
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', borderCurve: 'continuous', backgroundColor: COLOR.raised },
  whole: { width: '100%', height: '100%' },
});
