import '../polyfills';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { takeCamera } from '../state/camera';
import { followLanguage, start, useApp } from '../state/library';
import { NoticeBar } from '../ui/NoticeBar';
import { COLOR, FADE_MS } from '../ui/theme';

export const unstable_settings = { initialRouteName: '(tabs)' };

void SplashScreen.preventAutoHideAsync();
// The f fades into the first photo, as the camera's start picture does.
SplashScreen.setOptions({ fade: true, duration: 500 });

export default function Root() {
  const ready = useApp((state) => state.ready);

  useEffect(() => {
    void start().then(() => takeCamera(useApp.getState().preferences.simulated));
    const awake = AppState.addEventListener('change', (state) => {
      if (state === 'active') followLanguage();
    });
    return () => {
      awake.remove();
    };
  }, []);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return <View style={styles.root} />;
  return (
    <GestureHandlerRootView style={styles.root}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'fade',
          animationDuration: FADE_MS,
          contentStyle: styles.root,
        }}
      />
      <NoticeBar />
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: COLOR.black } });
