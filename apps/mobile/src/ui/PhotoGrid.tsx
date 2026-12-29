import { displayFile, type Shot } from '@frs/application';
import { router } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayText, formatsText, linesOf, type Line } from '../core/photos';
import { useApp, useStrings } from '../state/library';
import { closePhotos, pick, readMore, togglePicked, usePhotos, useSmall } from '../state/photos';
import { Icon } from './Icon';
import { PhotoActions } from './PhotoActions';
import { Press } from './Press';
import { COLOR, FADE_MS, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

const COLUMNS = 3;
const GAP = 2;
/** The shape of a picture as the sensor sees it. */
const SHAPE = 2 / 3;
const DAY = 62;

const open = (id: string): void => {
  router.push(`/photo?id=${encodeURIComponent(id)}`);
};
const tap = (id: string): void => {
  if (usePhotos.getState().picked) togglePicked([id]);
  else open(id);
};
const hold = (id: string): void => {
  if (usePhotos.getState().picked) togglePicked([id]);
  else pick([id]);
};

/** The pictures on the camera, newest first, day by day. */
export function PhotoGrid() {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const shots = usePhotos((state) => state.shots);
  const picked = usePhotos((state) => state.picked);
  const older = usePhotos((state) => state.read < (state.total ?? 0));

  const tile = (width - (COLUMNS - 1) * GAP) / COLUMNS;
  const row = Math.round(tile * SHAPE) + GAP;
  const lines = useMemo(() => linesOf(shots, COLUMNS), [shots]);
  const places = useMemo(() => {
    let offset = 0;
    return lines.map((line, index) => {
      const length = 'day' in line ? DAY : row;
      const place = { length, offset, index };
      offset += length;
      return place;
    });
  }, [lines, row]);
  const now = useMemo(() => new Date(), []);
  const inDay = useCallback(
    (index: number): string[] => {
      const ids: string[] = [];
      for (const line of lines.slice(index + 1)) {
        if ('day' in line) break;
        ids.push(...line.shots.map(({ id }) => id));
      }
      return ids;
    },
    [lines],
  );
  const chosen = useMemo(() => (picked ? shots.filter(({ id }) => picked.has(id)) : []), [picked, shots]);

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <Word
          text={picked ? t.common.cancel : t.camera.disconnect}
          onPress={() => {
            if (picked) pick(undefined);
            else void closePhotos();
          }}
        />
        <Txt accessibilityLiveRegion="polite">{picked ? t.photos.picked(chosen.length) : ''}</Txt>
        {picked ? (
          <View style={styles.word} />
        ) : (
          <Word
            end
            text={t.photos.pick}
            onPress={() => {
              pick([]);
            }}
          />
        )}
      </View>
      <FlatList<Line>
        data={lines}
        keyExtractor={(line) => line.key}
        getItemLayout={(_, index) => places[index] ?? { length: row, offset: 0, index }}
        renderItem={({ item, index }) =>
          'day' in item ? (
            <DayLine
              text={dayText(item.day, now, t)}
              onAll={
                picked &&
                (() => {
                  togglePicked(inDay(index));
                })
              }
            />
          ) : (
            <View style={styles.row}>
              {item.shots.map((shot) => (
                <Tile key={shot.id} shot={shot} width={tile} height={row - GAP} />
              ))}
            </View>
          )
        }
        onEndReached={() => void readMore()}
        onEndReachedThreshold={2}
        initialNumToRender={12}
        windowSize={5}
        contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
        scrollIndicatorInsets={{ bottom: insets.bottom }}
        automaticallyAdjustsScrollIndicatorInsets={false}
        indicatorStyle="white"
        ListFooterComponent={
          older ? (
            <Txt kind="small" style={styles.older}>
              {t.photos.older}
            </Txt>
          ) : undefined
        }
      />
      <PhotoActions shots={chosen} bottom={insets.bottom + 16} />
    </View>
  );
}

function Word({ text, end = false, onPress }: { text: string; end?: boolean; onPress: () => void }) {
  return (
    <Press accessibilityLabel={text} onPress={onPress} style={[styles.word, end && styles.end]}>
      <Txt color={COLOR.dim}>{text}</Txt>
    </Press>
  );
}

function DayLine({ text, onAll }: { text: string; onAll: (() => void) | undefined }) {
  const t = useStrings();
  return (
    <View style={styles.day}>
      <Txt kind="row" color={COLOR.chalk} accessibilityRole="header">
        {text}
      </Txt>
      {onAll && (
        <Press accessibilityLabel={`${t.photos.all}, ${text}`} onPress={onAll} style={styles.all}>
          <Txt color={COLOR.dim}>{t.photos.all}</Txt>
        </Press>
      )}
    </View>
  );
}

const Tile = memo(function Tile({ shot, width, height }: { shot: Shot; width: number; height: number }) {
  const accent = useAccent();
  const t = useApp((state) => state.t);
  const uri = useSmall(displayFile(shot)?.handle);
  // Whoever scrolls back finds the pictures there.
  const [known] = useState(uri !== undefined);
  const picking = usePhotos((state) => state.picked !== undefined);
  const picked = usePhotos((state) => state.picked?.has(shot.id) ?? false);
  return (
    <Press
      accessibilityRole="imagebutton"
      accessibilityLabel={[shot.base, formatsText([shot])].join(', ')}
      accessibilityState={picking ? { selected: picked } : {}}
      accessibilityHint={picking ? undefined : t.photos.openHint}
      onPress={() => {
        tap(shot.id);
      }}
      onLongPress={() => {
        hold(shot.id);
      }}
      style={[styles.tile, { width, height }]}
    >
      {uri !== undefined && (
        <Animated.View
          entering={known ? undefined : FadeIn.duration(FADE_MS)}
          style={{ opacity: picking && !picked ? 0.5 : 1 }}
        >
          <Image source={{ uri }} style={{ width, height }} resizeMode="cover" fadeDuration={0} />
        </Animated.View>
      )}
      {picked && (
        <View style={[styles.picked, { borderColor: accent }]}>
          <View style={[styles.check, { backgroundColor: accent }]}>
            <Icon name="check" size={16} color={COLOR.black} line={2.2} />
          </View>
        </View>
      )}
    </Press>
  );
});

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  // Both sides alike, so that the number stands in the middle.
  word: { flex: 1, minHeight: 44, justifyContent: 'center', paddingHorizontal: MARGIN },
  end: { alignItems: 'flex-end' },
  day: {
    height: DAY,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingLeft: MARGIN,
    paddingBottom: 12,
  },
  all: { minHeight: 44, justifyContent: 'flex-end', paddingHorizontal: MARGIN },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP },
  tile: { backgroundColor: COLOR.raised, overflow: 'hidden' },
  picked: { ...StyleSheet.absoluteFill, borderWidth: 2.5 },
  check: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  older: { paddingHorizontal: MARGIN, paddingTop: 22 },
});
