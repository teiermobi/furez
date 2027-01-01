import '../polyfills';
import { Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { FrameLog, MEASURING } from '../look/FrameLog';
import { useDrawn } from '../look/LookPhoto';
import { getReady } from '../look/photos';
import { CAN_SIMULATE } from '../camera/backend';
import { hasNews, rehearsed } from '../camera/rehearsal';
import { takeCamera } from '../state/camera';
import { lookForNews } from '../state/collection';
import { followLanguage, prefer, start, useApp } from '../state/library';
import { seen } from '../state/link';
import { lookForVersion, rehearseNews } from '../state/news';
import { usePhotos } from '../state/photos';
import { goneTo } from '../state/place';
import { followVisits, visitSeen } from '../state/visit';
import { ArrivalNotice } from '../ui/ArrivalLine';
import { firstPhoto } from '../ui/Head';
import { NoticeBar } from '../ui/NoticeBar';
import { COLOR, FADE_MS } from '../ui/theme';
import { Waiting } from '../ui/Waiting';

export const unstable_settings = { initialRouteName: '(tabs)' };

void SplashScreen.preventAutoHideAsync();
// The f fades into the first photo, as the camera's start picture does.
SplashScreen.setOptions({ fade: true, duration: 500 });

export default function Root() {
  const [ready, setReady] = useState(false);
  const path = usePathname();
  useEffect(() => {
    goneTo(path);
  }, [path]);

  useEffect(() => {
    void start()
      .then(() =>
        CAN_SIMULATE && rehearsed() !== undefined ? prefer({ simulated: true, paired: true }) : undefined,
      )
      .then(() => getReady([useApp.getState().preferences.photo], [firstPhoto()]))
      .catch(() => undefined)
      .then(() => {
        setReady(true);
        void lookForNews();
        void lookForVersion().then(() => (CAN_SIMULATE && hasNews() ? rehearseNews() : undefined));
        return takeCamera(useApp.getState().preferences.simulated);
      });
    const stop = followVisits();
    let away = AppState.currentState === 'background';
    if (!away) seen(true);
    const awake = AppState.addEventListener('change', (state) => {
      // A message of iOS over the app is neither of both.
      if (state === 'background') {
        away = true;
        seen(false);
        visitSeen(false);
      }
      if (state !== 'active') return;
      if (away) {
        seen(true);
        visitSeen(true);
      }
      away = false;
      followLanguage();
      // In the camera's Wi-Fi there is no internet, and nothing shall come between its photos.
      if (!['closed', 'resting'].includes(usePhotos.getState().stage)) return;
      void lookForNews();
      void lookForVersion();
    });
    return () => {
      awake.remove();
      stop();
    };
  }, []);
  useDrawn(
    ready,
    useCallback(() => void SplashScreen.hideAsync(), []),
  );

  if (!ready) return <View style={styles.root} />;
  return (
    <GestureHandlerRootView style={styles.root}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'fade',
          animationDuration: FADE_MS,
          // The way back lies at the edge of the screen, the finger drives the same soft change. Further in it would get
          // in the way of the scales.
          gestureEnabled: true,
          fullScreenGestureEnabled: false,
          animationMatchesGesture: true,
          contentStyle: styles.root,
        }}
      />
      <Waiting />
      <NoticeBar />
      <ArrivalNotice />
      {MEASURING && <FrameLog />}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: COLOR.black } });
