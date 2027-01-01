import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { cameraSign } from '../core/link';
import { useCamera } from '../state/camera';
import { useApp, useStrings } from '../state/library';
import { useLink } from '../state/link';
import { usePhotos } from '../state/photos';
import { ArrivalLine, useArrivalSign } from './ArrivalLine';
import { Press } from './Press';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, TARGET, useAccent } from './theme';
import { Txt } from './Txt';

/** How it is with the camera, in the head of the first page: the dot is lit as long as it is there. A new photo is worth more. */
export function CameraLine() {
  const t = useStrings();
  const accent = useAccent();
  const paired = useApp((state) => state.preferences.paired);
  const connected = useCamera(({ overview }) => overview?.state.camera != null);
  const photos = usePhotos(({ stage }) => stage === 'open');
  const { phase, letGo } = useLink();
  const sign = cameraSign({ paired, phase, connected, photos, letGo });
  const arrival = useArrivalSign();
  if (arrival !== undefined)
    return (
      <Animated.View key="arrival" entering={FadeIn.duration(FADE_MS)} style={styles.place}>
        <ArrivalLine sign={arrival} style={styles.line} />
      </Animated.View>
    );
  if (sign === undefined) return null;
  const text = t.camera.signs[sign];
  const here = sign === 'here';
  return (
    <Animated.View key={sign} entering={FadeIn.duration(FADE_MS)} style={styles.place}>
      <Press
        accessibilityLabel={text}
        onPress={() => {
          router.navigate('/camera');
        }}
        style={styles.line}
      >
        <View style={[styles.dot, here ? { backgroundColor: accent, borderColor: accent } : undefined]} />
        <Txt
          kind="small"
          color={here ? COLOR.chalk : COLOR.plain}
          numberOfLines={1}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
          style={styles.words}
        >
          {text}
        </Txt>
      </Press>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  line: { height: TARGET, paddingLeft: 6, flexDirection: 'row', alignItems: 'center', gap: 9 },
  /** Only as wide as its words: beside them nothing can be tapped. */
  place: { alignSelf: 'flex-start', maxWidth: '100%' },
  words: { flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 3.5, borderWidth: 1, borderColor: COLOR.plain },
});
