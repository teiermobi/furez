import { usePathname } from 'expo-router';
import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useCamera } from '../state/camera';
import { useStrings } from '../state/library';
import { CameraDrawing } from './CameraDrawing';
import { Screen } from './Screen';
import { FADE_MS, MARGIN } from './theme';
import { Txt } from './Txt';

/** The one thing there is to do when the camera has a menu open. `full`: over everything else. */
export function TapShutter({ full = false }: { full?: boolean }) {
  const t = useStrings();
  return (
    <Screen full={full} title={t.camera.waitingTitle} picture={<CameraDrawing part="shutter" waiting />}>
      <Txt style={[styles.text, full && styles.full]} accessibilityLiveRegion="polite">
        {t.camera.waitingText}
      </Txt>
    </Screen>
  );
}

/**
 * The camera has a menu open. Wherever that happens, this one thing is all there is to do, and nothing here is lost. Only
 * the page of the camera says it itself when nobody has tapped anything: the way to the other places stays open.
 */
export function Waiting() {
  const path = usePathname();
  const waiting = useCamera((state) => state.waiting && !(state.byItself && path === '/camera'));
  if (!waiting) return null;
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS)}
      style={StyleSheet.absoluteFill}
      accessibilityViewIsModal
    >
      <TapShutter full />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  text: { paddingHorizontal: MARGIN, paddingBottom: 14 },
  full: { paddingBottom: 60 },
});
