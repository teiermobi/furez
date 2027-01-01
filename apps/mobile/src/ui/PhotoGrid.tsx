import { displayFile, type Shot } from '@frs/application';
import { router } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { dayText, formatsText, linesOf, type Line } from '../core/photos';
import { useApp, useStrings } from '../state/library';
import { pick, readMore, togglePicked, usePhotos, useSmall } from '../state/photos';
import { endPhotos } from '../state/visit';
import { Head, HeadWord, useEdges } from './Head';
import { Icon } from './Icon';
import { PhotoActions } from './PhotoActions';
import { Press } from './Press';
import { CARD_MARGIN } from './layout';
import { COLOR, CORNER, FADE_MS, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

const COLUMNS = 3;
const GAP = 6;
/** The shape of a picture as the sensor sees it. */
const SHAPE = 2 / 3;
/** The line with the day. The first one stands right under the head, as a title does on other pages. */
const DAY = 62;
const FIRST_DAY = 44;
/** What can be done with the chosen pictures stands over the end of the list. */
const ACTIONS = 64;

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
  const { foot } = useEdges();
  const { width } = useWindowDimensions();
  const shots = usePhotos((state) => state.shots);
  const picked = usePhotos((state) => state.picked);
  const older = usePhotos((state) => state.read < (state.total ?? 0));

  const tile = (width - 2 * CARD_MARGIN - (COLUMNS - 1) * GAP) / COLUMNS;
  const row = Math.round(tile * SHAPE) + GAP;
  const lines = useMemo(() => linesOf(shots, COLUMNS), [shots]);
  const places = useMemo(() => {
    let offset = 0;
    return lines.map((line, index) => {
      const length = 'day' in line ? (index === 0 ? FIRST_DAY : DAY) : row;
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
    <View style={styles.page}>
      <Head
        left={
          <HeadWord
            text={picked ? t.common.cancel : t.common.done}
            onPress={() => {
              if (picked) pick(undefined);
              else endPhotos();
            }}
          />
        }
        middle={<Txt accessibilityLiveRegion="polite">{picked ? t.photos.picked(chosen.length) : ''}</Txt>}
        right={
          !picked && (
            <HeadWord
              text={t.photos.pick}
              onPress={() => {
                pick([]);
              }}
            />
          )
        }
      />
      <FlatList<Line>
        data={lines}
        keyExtractor={(line) => line.key}
        getItemLayout={(_, index) => places[index] ?? { length: row, offset: 0, index }}
        renderItem={({ item, index }) =>
          'day' in item ? (
            <DayLine
              first={index === 0}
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
        onEndReachedThreshold={1}
        initialNumToRender={12}
        windowSize={5}
        contentContainerStyle={{ paddingBottom: foot + ACTIONS }}
        scrollIndicatorInsets={{ bottom: foot }}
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
      <PhotoActions shots={chosen} bottom={foot} />
    </View>
  );
}

function DayLine({ first, text, onAll }: { first: boolean; text: string; onAll: (() => void) | undefined }) {
  const t = useStrings();
  return (
    <View style={[styles.day, { height: first ? FIRST_DAY : DAY }]}>
      <Txt kind="row" color={COLOR.chalk} accessibilityRole="header" style={styles.date}>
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
  day: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingLeft: MARGIN,
  },
  date: { paddingBottom: 12 },
  all: { alignSelf: 'stretch', justifyContent: 'flex-end', paddingBottom: 12, paddingHorizontal: MARGIN },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP, marginLeft: CARD_MARGIN },
  tile: {
    backgroundColor: COLOR.raised,
    overflow: 'hidden',
    borderRadius: CORNER.grid,
    borderCurve: 'continuous',
  },
  picked: {
    ...StyleSheet.absoluteFill,
    borderWidth: 2.5,
    borderRadius: CORNER.grid,
    borderCurve: 'continuous',
  },
  check: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  older: { paddingHorizontal: MARGIN, paddingTop: 22 },
});
