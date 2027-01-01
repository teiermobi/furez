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
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, MARGIN, ON_PHOTO, useAccent } from './theme';
import { Txt } from './Txt';

const HEIGHT = 30;
/** Between the buttons of the head and the line. */
const GAP = 6;
/** What the line takes from the page below the head. The room stays when there is nothing to say: nothing jumps. */
export const CAMERA_ROOM = HEIGHT + GAP;

/** How it is with the camera, on the first page: the dot is lit as long as it is there. A new photo is worth more. */
export function CameraLine({ top }: { top: number }) {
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
      <Animated.View
        key="arrival"
        entering={FadeIn.duration(FADE_MS)}
        style={[styles.place, { top: top + GAP }]}
      >
        <ArrivalLine sign={arrival} style={styles.line} />
      </Animated.View>
    );
  if (sign === undefined) return null;
  const text = t.camera.signs[sign];
  const here = sign === 'here';
  return (
    <Animated.View key={sign} entering={FadeIn.duration(FADE_MS)} style={[styles.place, { top: top + GAP }]}>
      <Press
        accessibilityLabel={text}
        hitSlop={8}
        onPress={() => {
          router.navigate('/camera');
        }}
        style={styles.line}
      >
        <View style={[styles.dot, here ? { backgroundColor: accent, borderColor: accent } : undefined]} />
        <Txt
          kind="small"
          color={COLOR.chalk}
          numberOfLines={1}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
          style={ON_PHOTO}
        >
          {text}
        </Txt>
      </Press>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: MARGIN },
  line: { height: HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 7, height: 7, borderRadius: 3.5, borderWidth: 1, borderColor: COLOR.chalk },
});
