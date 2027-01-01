import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { arrivalSign, type ArrivalSign } from '../core/arrival';
import { againArrivals, useArrivals } from '../state/arrivals';
import { useCamera } from '../state/camera';
import { tell, useApp, useStrings } from '../state/library';
import { usePlace } from '../state/place';
import { Press } from './Press';
import { Working } from './Steps';
import { COLOR, FADE_MS, LARGEST_DIAL_TEXT, ON_PHOTO } from './theme';
import { Txt } from './Txt';

/** The small photo beside the words. */
const SMALL = 34;
/** Where nothing else has to say that a photo has come. */
const QUIET: readonly string[] = ['/', '/arrived'];

/** What the line on the first page says about a new photo, when there is one. */
export function useArrivalSign(): ArrivalSign | undefined {
  const linked = useCamera(({ overview }) => overview?.state.camera != null);
  return useArrivals((state) => arrivalSign({ ...state, linked }));
}

/** A new photo comes by itself: first the words, then the photo beside them. Nobody has to tap anything. */
export function ArrivalLine({ sign, style }: { sign: ArrivalSign; style: StyleProp<ViewStyle> }) {
  const t = useStrings().arrivals;
  const { at, count, round, came } = useArrivals();
  const picture = round > 0 ? came.at(-1)?.picture : undefined;
  const text = { comes: t.comes(at, count), came: t.came(round), waits: t.waits }[sign];
  return (
    <Press
      accessibilityLabel={text}
      accessibilityLiveRegion="polite"
      hitSlop={8}
      onPress={() => {
        if (sign === 'waits') againArrivals();
        else if (round > 0) router.navigate('/arrived');
      }}
      style={style}
    >
      {sign === 'comes' && <Awake />}
      {picture !== undefined ? (
        <View style={styles.photo}>
          <Animated.View key={picture} entering={FadeIn.duration(FADE_MS)} style={StyleSheet.absoluteFill}>
            <Image source={{ uri: picture }} style={styles.whole} fadeDuration={0} />
          </Animated.View>
        </View>
      ) : (
        sign === 'comes' && <Working />
      )}
      {sign === 'waits' && <View style={styles.dot} />}
      <Animated.View
        key={text}
        entering={FadeIn.duration(FADE_MS)}
        exiting={FadeOut.duration(FADE_MS)}
        style={styles.words}
      >
        <Txt
          kind="small"
          color={COLOR.chalk}
          numberOfLines={1}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
          style={ON_PHOTO}
        >
          {text}
        </Txt>
      </Animated.View>
    </Press>
  );
}

/** A phone that goes to sleep in the middle of it leaves the camera's Wi-Fi. */
function Awake() {
  useKeepAwake('arrivals');
  return null;
}

/** On every other page the word at the foot of the screen says it, once all of them are there. */
export function ArrivalNotice() {
  useEffect(
    () =>
      useArrivals.subscribe(({ brought }, { brought: before }) => {
        if (!brought || brought === before || QUIET.includes(usePlace.getState().path)) return;
        const { arrivals } = useApp.getState().t;
        tell(arrivals.came(brought.count), {
          label: arrivals.look,
          run: () => {
            router.navigate('/arrived');
          },
        });
      }),
    [],
  );
  return null;
}

const styles = StyleSheet.create({
  photo: {
    width: SMALL,
    height: SMALL,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: COLOR.raised,
  },
  whole: { width: '100%', height: '100%' },
  words: { flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 3.5, borderWidth: 1, borderColor: COLOR.chalk },
});
