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
import { useArrivals, type Arrived } from '../state/arrivals';
import { useStrings } from '../state/library';
import { GlassButton } from '../ui/Glass';
import { GLASS_EDGE, useEdges } from '../ui/Head';
import { goBack } from '../ui/Screen';
import { COLOR } from '../ui/theme';
import { Txt } from '../ui/Txt';

const CLOSEST = 4;

/** The photos that have come by themselves, large. They are in the Photos app already: here is nothing to do. */
export default function ArrivedPage() {
  const t = useStrings();
  const came = useArrivals((state) => state.came);
  const { head } = useEdges(true);
  const { width, height } = useWindowDimensions();
  const last = came.length - 1;
  const [first] = useState(last);
  const [at, setAt] = useState(last);
  useEffect(() => {
    if (last < 0) goBack();
  }, [last]);
  const settle = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>): void => {
      setAt(Math.round(nativeEvent.contentOffset.x / width));
    },
    [width],
  );
  const shown = came[at];
  if (last < 0) return <View style={styles.page} />;
  return (
    <View style={styles.page}>
      <FlatList
        data={came}
        keyExtractor={({ id }) => String(id)}
        renderItem={({ item }) => <Picture photo={item} width={width} height={height} />}
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        initialScrollIndex={first}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        windowSize={3}
        onMomentumScrollEnd={settle}
      />
      <View style={[styles.head, { top: head }]} pointerEvents="box-none">
        <GlassButton icon="back" label={t.common.back} onPress={goBack} />
        <View style={styles.about} accessible>
          <Txt numberOfLines={1}>{came.length > 1 ? t.home.of(at + 1, came.length) : t.arrivals.title}</Txt>
          {shown?.kept === true && (
            <Txt kind="small" numberOfLines={1}>
              {t.photos.kept(1)}
            </Txt>
          )}
        </View>
      </View>
    </View>
  );
}

function Picture({ photo, width, height }: { photo: Arrived; width: number; height: number }) {
  const t = useStrings();
  const size = { width, height };
  return (
    <ScrollView
      style={size}
      contentContainerStyle={size}
      maximumZoomScale={photo.picture === undefined ? 1 : CLOSEST}
      minimumZoomScale={1}
      centerContent
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      accessible
      accessibilityRole="image"
      accessibilityLabel={t.arrivals.title}
    >
      {photo.picture !== undefined && (
        <Image source={{ uri: photo.picture }} style={size} resizeMode="contain" fadeDuration={0} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  head: {
    position: 'absolute',
    left: GLASS_EDGE,
    right: GLASS_EDGE,
    flexDirection: 'row',
    alignItems: 'center',
  },
  about: { flex: 1, alignItems: 'center', marginRight: 44 },
});
