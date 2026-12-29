import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useCamera } from '../state/camera';
import { useStrings } from '../state/library';
import { CameraDrawing } from './CameraDrawing';
import { Screen } from './Screen';
import { FADE_MS, MARGIN } from './theme';
import { Txt } from './Txt';

/** The camera has a menu open. Wherever that happens, this one thing is all there is to do, and nothing here is lost. */
export function Waiting() {
  const t = useStrings();
  const waiting = useCamera((state) => state.waiting);
  if (!waiting) return null;
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS)}
      style={StyleSheet.absoluteFill}
      accessibilityViewIsModal
    >
      <Screen full title={t.camera.waitingTitle} picture={<CameraDrawing part="shutter" waiting />}>
        <Txt style={styles.text} accessibilityLiveRegion="polite">
          {t.camera.waitingText}
        </Txt>
      </Screen>
    </Animated.View>
  );
}

const styles = StyleSheet.create({ text: { paddingHorizontal: MARGIN, paddingBottom: 60 } });
