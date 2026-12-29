import type { RecipeSettings } from '@frs/domain';
import { useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSharedValue, withTiming } from 'react-native-reanimated';
import { LookPhoto } from '../look/LookPhoto';
import { useLooks } from '../look/looks';
import { lightBehindNames, usePhoto } from '../look/photos';
import { useStrings } from '../state/library';
import { Dial, type DialName } from './Dial';
import { GlassButton } from './Glass';
import { GLASS_EDGE, useEdges } from './Head';
import { goBack } from './Screen';
import { COLOR, FADE_MS, MARGIN, ON_PHOTO } from './theme';
import { Txt } from './Txt';

/** One of many, chosen like at the camera: the dial over the picture, with everything else as it is. */
export function DialPage({
  title,
  names,
  settings,
  start,
  onRest,
}: {
  title: string;
  names: readonly DialName[];
  /** What each of the names makes of the photo. */
  settings: readonly RecipeSettings[];
  start: number;
  onRest: (index: number) => void;
}) {
  const t = useStrings();
  const { head } = useEdges(true);
  const { width, height } = useWindowDimensions();
  const looks = useLooks(settings, start);
  const photo = usePhoto();
  const light = useSharedValue(lightBehindNames(photo));
  useEffect(() => {
    light.value = withTiming(lightBehindNames(photo), { duration: FADE_MS });
  }, [photo, light]);
  return (
    <View style={styles.page}>
      <LookPhoto looks={looks} size={{ width, height }} light={light} style={StyleSheet.absoluteFill} />
      <Dial
        names={names}
        position={looks.position}
        at={start}
        height={height}
        label={title}
        onRest={onRest}
        onOpen={goBack}
      />
      <View style={[styles.head, { top: head }]} pointerEvents="box-none">
        <GlassButton icon="back" label={t.common.back} onPress={goBack} />
        <Txt
          color={COLOR.chalk}
          style={[ON_PHOTO, styles.title]}
          numberOfLines={1}
          accessibilityRole="header"
        >
          {title}
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: {
    position: 'absolute',
    left: GLASS_EDGE,
    right: MARGIN,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  title: { flex: 1 },
});
