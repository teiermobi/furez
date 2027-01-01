import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { PhotoStage } from '../../camera/photo-source';
import { photoProblemText } from '../../core/errors';
import { photosPage } from '../../core/photos';
import { guide, useCamera } from '../../state/camera';
import { useApp, useStrings } from '../../state/library';
import { usePhotos } from '../../state/photos';
import { againPhotos, endPhotos, useVisit } from '../../state/visit';
import { CameraDrawing } from '../../ui/CameraDrawing';
import { HeadWord } from '../../ui/Head';
import { PhotoGrid } from '../../ui/PhotoGrid';
import { Button } from '../../ui/Press';
import { Progress } from '../../ui/Progress';
import { Passage } from '../../ui/Row';
import { Screen } from '../../ui/Screen';
import { FADE_MS, MARGIN } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

/** Where the camera asks. What it says there is only on the camera. */
const ASKING = ['OK'];
/** How far the way is at each of its stages, for the line that fills. */
const SHARES: Readonly<Partial<Record<PhotoStage, number>>> = {
  bluetooth: 0.12,
  network: 0.34,
  permit: 0.5,
  camera: 0.66,
  confirm: 0.78,
  open: 0.9,
};

/**
 * The pictures on the camera, without a cable: over its own Wi-Fi, which the phone joins for that time. To come here is
 * all it takes (state/visit.ts); the page says what is going on, and what there is to do at the camera.
 */
export default function PhotosPlace() {
  const state = usePhotos(photosPage);
  const awaited = useVisit(({ present, wished }) => present && wished);
  const paired = useApp((app) => app.preferences.paired);
  // A trial waits for the camera to be switched off and on. Until then nothing else may connect to it.
  const trial = useCamera(({ trialReturned }) => trialReturned);
  const available = usePhotos((photos) => photos.available);
  const opens = awaited && available && paired && !trial;
  const page = state === 'closed' && opens ? 'way' : state;
  const connected = usePhotos(({ stage }) => stage !== 'closed' && stage !== 'resting' && stage !== 'away');
  return (
    <Animated.View key={page} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
      {connected && <Awake />}
      {page === 'closed' && <Closed trial={trial} paired={paired} available={available} />}
      {page === 'way' && <OnTheWay />}
      {page === 'away' && <Away />}
      {page === 'confirm' && <Confirm />}
      {page === 'none' && <None />}
      {page === 'grid' && <PhotoGrid />}
    </Animated.View>
  );
}

/** The screen stays on as long as the phone is with the camera, also under a picture on top of this page. */
function Awake() {
  useKeepAwake('photos');
  return null;
}

/** Nothing opens by itself: somebody has closed the photos, or something has to be done first. */
function Closed({ trial, paired, available }: { trial: boolean; paired: boolean; available: boolean }) {
  const t = useStrings();
  const p = t.photos;
  const problem = usePhotos((state) => state.problem);
  const busy = useCamera((state) => state.work !== undefined);
  const toCamera = (): void => {
    if (!trial) guide(1, 'photos');
    router.navigate('/camera');
  };
  if (!available)
    return (
      <Screen title={t.camera.unavailableTitle} picture={<CameraDrawing part="film" />}>
        <Text>{p.unavailable}</Text>
      </Screen>
    );
  if (trial || !paired || problem === 'NOT_PAIRED')
    return (
      <Screen
        title={p.title}
        picture={<CameraDrawing part="bluetooth" />}
        foot={<Button label={trial ? p.toTrial : p.setUp} onPress={toCamera} />}
      >
        <Text>{trial ? p.afterTrial : p.first}</Text>
      </Screen>
    );
  if (problem === 'BLUETOOTH_OFF')
    return (
      <Screen title={t.camera.offTheAir} picture={<CameraDrawing part="shutter" />}>
        <Text>{p.offTheAir}</Text>
      </Screen>
    );
  return (
    <Screen
      title={problem === undefined ? p.title : t.camera.failed}
      picture={<CameraDrawing part="shutter" />}
      foot={
        <>
          <Button
            label={problem === undefined ? p.connect : t.common.again}
            disabled={busy}
            onPress={againPhotos}
          />
          {(problem === 'NETWORK_DENIED' || problem === 'BLUETOOTH_DENIED') && (
            <Button kind="quiet" label={p.settings} onPress={() => void Linking.openSettings()} />
          )}
        </>
      }
    >
      {problem === undefined ? (
        <>
          <Text>{p.text}</Text>
          <Passage>{p.before}</Passage>
        </>
      ) : (
        <Passage warn>{photoProblemText(problem, t)}</Passage>
      )}
    </Screen>
  );
}

function Stop() {
  const t = useStrings();
  return <Button kind="quiet" label={t.common.cancel} onPress={endPhotos} />;
}

/** The camera is off. As soon as it is on, the way goes on. */
function Away() {
  const t = useStrings();
  const switchOn = useCamera((state) => state.switchOn);
  return (
    <Screen
      title={t.camera.onTitle}
      picture={<CameraDrawing part="switch" waiting />}
      foot={
        <>
          {switchOn && <Button kind="quiet" label={t.camera.simulatedOn} onPress={switchOn} />}
          <Stop />
        </>
      }
    >
      <Text>{t.photos.away}</Text>
    </Screen>
  );
}

function Confirm() {
  const p = useStrings().photos;
  return (
    <Screen
      title={p.confirmTitle}
      picture={<CameraDrawing part="menu" waiting screen={ASKING} />}
      foot={<Stop />}
    >
      <Text>{p.confirm}</Text>
      <Progress share={SHARES.confirm ?? 0} label={p.confirmTitle} />
    </Screen>
  );
}

/** Connected, and there is nothing on the card. */
function None() {
  const t = useStrings();
  return (
    <Screen
      title={t.photos.noneTitle}
      picture={<CameraDrawing part="shutter" />}
      left={<HeadWord text={t.common.done} onPress={endPhotos} />}
    >
      <Text>{t.photos.noneText}</Text>
    </Screen>
  );
}

/** One line says what is going on, another one how far it is. What iOS asks on the way is said before it does. */
function OnTheWay() {
  const p = useStrings().photos;
  const stage = usePhotos((state) => state.stage);
  const stages: Readonly<Partial<Record<PhotoStage, string>>> = p.stages;
  const text = stages[stage] ?? p.stages.bluetooth;
  return (
    <Screen title={p.opening} picture={<CameraDrawing part="shutter" />} foot={<Stop />}>
      <View style={styles.stage}>
        <Animated.View key={text} entering={FadeIn.duration(FADE_MS)} accessibilityLiveRegion="polite">
          <Text>{text}</Text>
        </Animated.View>
      </View>
      <Progress share={SHARES[stage] ?? SHARES.bluetooth ?? 0} label={text} />
      <Passage>{p.asks}</Passage>
    </Screen>
  );
}

function Text({ children }: { children: ReactNode }) {
  return <Txt style={styles.text}>{children}</Txt>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  /** Room for two lines, so that nothing moves when the words change. */
  stage: { minHeight: 64 },
  text: { paddingHorizontal: MARGIN, paddingBottom: 14 },
});
