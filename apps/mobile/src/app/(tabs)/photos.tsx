import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Linking, StyleSheet } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { photoProblemText } from '../../core/errors';
import { photosPage } from '../../core/photos';
import { useCamera } from '../../state/camera';
import { useApp, useStrings } from '../../state/library';
import { closePhotos, openPhotos, usePhotos } from '../../state/photos';
import { CameraDrawing } from '../../ui/CameraDrawing';
import { HeadWord } from '../../ui/Head';
import { PhotoGrid } from '../../ui/PhotoGrid';
import { Button } from '../../ui/Press';
import { Passage } from '../../ui/Row';
import { Screen } from '../../ui/Screen';
import { StepLines } from '../../ui/Steps';
import { FADE_MS, MARGIN } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

/** Where the camera asks. What it says there is only on the camera. */
const ASKING = ['OK'];
const WAY = ['bluetooth', 'network', 'camera'] as const;

/** The pictures on the camera, without a cable: over its own Wi-Fi, which the phone joins for that time. */
export default function PhotosPlace() {
  const page = usePhotos(photosPage);
  const connected = usePhotos((state) => state.stage !== 'closed' && state.stage !== 'resting');
  return (
    <Animated.View key={page} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
      {connected && <Awake />}
      {page === 'closed' && <Closed />}
      {page === 'way' && <OnTheWay />}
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

function Closed() {
  const t = useStrings();
  const p = t.photos;
  const available = usePhotos((state) => state.available);
  const problem = usePhotos((state) => state.problem);
  const paired = useApp((state) => state.preferences.paired);
  // A trial waits for the camera to be switched off and on. Until then nothing else may connect to it.
  const trial = useCamera((state) => state.trialReturned);
  const busy = useCamera((state) => state.work !== undefined);
  const toCamera = (): void => {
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
  return (
    <Screen
      title={p.title}
      picture={<CameraDrawing part="shutter" />}
      foot={
        <>
          <Button label={p.connect} disabled={busy} onPress={() => void openPhotos()} />
          {problem === 'NETWORK_DENIED' && (
            <Button kind="quiet" label={p.settings} onPress={() => void Linking.openSettings()} />
          )}
        </>
      }
    >
      <Text>{p.text}</Text>
      {problem === undefined ? (
        <Passage>{p.before}</Passage>
      ) : (
        <Passage warn>{photoProblemText(problem, t)}</Passage>
      )}
    </Screen>
  );
}

function Stop() {
  const t = useStrings();
  return <Button kind="quiet" label={t.common.cancel} onPress={() => void closePhotos()} />;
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
      left={<HeadWord text={t.camera.disconnect} onPress={() => void closePhotos()} />}
    >
      <Text>{t.photos.noneText}</Text>
    </Screen>
  );
}

function OnTheWay() {
  const p = useStrings().photos;
  const stage = usePhotos((state) => state.stage);
  const again = stage === 'again' || stage === 'resting';
  // The question about the local network belongs to joining the camera's Wi-Fi.
  const now = again || stage === 'permit' ? 'network' : (WAY.find((step) => step === stage) ?? 'camera');
  const at = WAY.indexOf(now);
  return (
    <Screen title={again ? p.again : p.opening} foot={<Stop />}>
      <StepLines
        steps={WAY.map((step, index) => ({
          key: step,
          text: p.stages[step],
          state: index < at ? 'done' : index === at ? 'now' : 'next',
        }))}
        note={p.stageNotes[stage === 'permit' ? stage : now]}
      />
    </Screen>
  );
}

function Text({ children }: { children: ReactNode }) {
  return <Txt style={styles.text}>{children}</Txt>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  text: { paddingHorizontal: MARGIN, paddingBottom: 14 },
});
