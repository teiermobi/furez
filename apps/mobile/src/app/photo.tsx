import { displayFile, type Shot } from '@frs/application';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Image,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { moment } from '../core/describe';
import { formatsText, isMovie, sizeOf, sizeText } from '../core/photos';
import { useStrings } from '../state/library';
import { readMore, useLarge, usePhotos, useSmall } from '../state/photos';
import { GlassButton } from '../ui/Glass';
import { PhotoActions } from '../ui/PhotoActions';
import { goBack } from '../ui/Screen';
import { COLOR, FADE_MS } from '../ui/theme';
import { Txt } from '../ui/Txt';

const CLOSEST = 4;

/** One picture on the whole screen. The others lie to its left and right. */
export default function PhotoPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const shots = usePhotos((state) => state.shots);
  const [first] = useState(() => shots.findIndex((shot) => shot.id === id));
  const gone = first < 0 || shots.length === 0;
  // The camera has gone meanwhile. The page below says why.
  useEffect(() => {
    if (gone) goBack();
  }, [gone]);
  if (gone) return <View style={styles.page} />;
  return <Pictures shots={shots} first={first} />;
}

function Pictures({ shots, first }: { shots: readonly Shot[]; first: number }) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [at, setAt] = useState(first);
  const shot = shots[at];
  const settle = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>): void => {
      const next = Math.round(nativeEvent.contentOffset.x / width);
      setAt(next);
      if (next > shots.length - 12) void readMore();
    },
    [width, shots.length],
  );
  return (
    <View style={styles.page}>
      <FlatList
        data={shots}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => (
          <Picture shot={item} width={width} height={height} near={Math.abs(index - at) <= 1} />
        )}
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        initialScrollIndex={first}
        extraData={at}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        windowSize={3}
        onMomentumScrollEnd={settle}
      />
      <View style={[styles.head, { top: insets.top + 4 }]} pointerEvents="box-none">
        <GlassButton icon="back" label={t.common.back} onPress={goBack} />
        {shot && (
          <View style={styles.about} accessible>
            {shot.takenAt !== undefined && <Txt numberOfLines={1}>{moment(shot.takenAt, t)}</Txt>}
            <Txt kind="small" numberOfLines={1}>
              {`${formatsText([shot])}, ${sizeText(sizeOf(shot.files), t)}`}
            </Txt>
          </View>
        )}
      </View>
      <PhotoActions shots={shot ? [shot] : []} bottom={Math.max(insets.bottom, 16) + 8} />
    </View>
  );
}

/** First the small copy that is already there, then the camera's copy for a screen over it. */
function Picture({
  shot,
  width,
  height,
  near,
}: {
  shot: Shot;
  width: number;
  height: number;
  near: boolean;
}) {
  const t = useStrings();
  const handle = displayFile(shot)?.handle;
  const small = useSmall(handle);
  const large = useLarge(isMovie(shot) ? undefined : handle, near);
  const size = { width, height };
  return (
    <ScrollView
      style={size}
      contentContainerStyle={size}
      maximumZoomScale={large === undefined ? 1 : CLOSEST}
      minimumZoomScale={1}
      centerContent
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      accessible
      accessibilityRole="image"
      accessibilityLabel={shot.takenAt === undefined ? shot.base : moment(shot.takenAt, t)}
    >
      {small !== undefined && large === undefined && (
        <Image source={{ uri: small }} style={size} resizeMode="contain" fadeDuration={0} />
      )}
      {large !== undefined && (
        <Animated.View entering={FadeIn.duration(FADE_MS)} style={StyleSheet.absoluteFill}>
          <Image source={{ uri: large }} style={size} resizeMode="contain" fadeDuration={0} />
        </Animated.View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  about: { flex: 1, alignItems: 'center', marginRight: 44 },
});
