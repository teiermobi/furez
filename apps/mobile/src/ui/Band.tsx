import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import {
  chosenness,
  lengthOf,
  offsetAt,
  placeAt,
  stopsOf,
  wordsOf,
  type BandId,
  type Control,
} from '../core/instrument';
import { useStrings } from '../state/library';
import { COLOR, FONT, useAccent } from './theme';
import { Txt } from './Txt';

/** From one tick to the next. A temperature has so many of them that they stand closer. */
const PITCH = 26;
const FINE_PITCH = 7;
const LENGTHS = [12, 18, 26] as const;
/** From one word to the next. */
const GAP = 34;
/** The words are a little smaller than the setting they belong to. */
const WORDS = 0.84;

const tickStops = new Map<BandId, number[]>();
/** Where the ticks of a scale stand. Always the same list, so that nothing is laid out twice. */
export function stopsOfTicks(id: BandId, count: number): number[] {
  const known = tickStops.get(id);
  if (known) return known;
  const pitch = id === 'kelvin' ? FINE_PITCH : PITCH;
  const stops = Array.from({ length: count }, (_, stop) => stop * pitch);
  tickStops.set(id, stops);
  return stops;
}

interface BandProps {
  id: BandId;
  kind: Exclude<Control['kind'], 'plane'>;
  stops: number[] | undefined;
  /** Where the value of the recipe stands. */
  place: number;
  /** The band under the finger, and how far it has been pulled. */
  owner: SharedValue<string>;
  offset: SharedValue<number>;
  /** How far all bands are pushed aside for a moment. */
  drift: SharedValue<number>;
  height: number;
  width: number;
  letters: number;
  onStops: (id: BandId, stops: number[]) => void;
}

/** The value of one setting: ticks or words that pass under the mark in the middle. */
export const Band = memo(function Band({
  id,
  kind,
  stops,
  place,
  owner,
  offset,
  drift,
  height,
  width,
  letters,
  onStops,
}: BandProps) {
  const pulled = useDerivedValue(() =>
    owner.value === id ? offset.value + drift.value : offsetAt(stops ?? [], place),
  );
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: -pulled.value }] }));
  return (
    <View style={{ width, height }}>
      <Animated.View style={[styles.row, { left: width / 2, opacity: stops ? 1 : 0 }, moved]}>
        {kind === 'ticks' ? (
          <TickLine id={id} stops={stops ?? []} height={height} />
        ) : (
          <WordLine
            id={id}
            stops={stops}
            pulled={pulled}
            height={height}
            letters={letters * WORDS}
            onStops={onStops}
          />
        )}
      </Animated.View>
      <View style={[styles.edge, styles.left]} />
      <View style={[styles.edge, styles.right]} />
    </View>
  );
});

function TickLine({ id, stops, height }: { id: BandId; stops: number[]; height: number }) {
  const lines = useMemo(() => {
    const all: [string, string, string] = ['', '', ''];
    stops.forEach((x, stop) => {
      const size = lengthOf(id, stop);
      if (size === undefined) return;
      const long = LENGTHS[size];
      all[size] += `M${x + 1} ${(height - long) / 2}v${long}`;
    });
    return all;
  }, [stops, id, height]);
  return (
    <Svg width={(stops.at(-1) ?? 0) + 2} height={height} style={styles.ticks}>
      <Path d={lines[0]} stroke={COLOR.dim} strokeWidth={1.2} />
      <Path d={lines[1]} stroke={COLOR.plain} strokeWidth={1.2} />
      <Path d={lines[2]} stroke={COLOR.chalk} strokeWidth={1.5} />
    </Svg>
  );
}

function WordLine({
  id,
  stops,
  pulled,
  height,
  letters,
  onStops,
}: {
  id: BandId;
  stops: number[] | undefined;
  pulled: SharedValue<number>;
  height: number;
  letters: number;
  onStops: (id: BandId, stops: number[]) => void;
}) {
  const t = useStrings();
  const words = useMemo(() => wordsOf(id, t) ?? [], [id, t]);
  const line = useRef<ViewInstance>(null);
  // Known before anything is drawn.
  useLayoutEffect(() => {
    const widths = Array.from(line.current?.children ?? []).map((word) => word.getBoundingClientRect().width);
    onStops(id, stopsOf(widths, GAP));
  }, [id, words, letters, onStops]);
  const place = useDerivedValue(() => placeAt(stops ?? [], pulled.value));
  return (
    <View ref={line} style={styles.words}>
      {words.map((word, stop) => (
        <Word
          key={word}
          word={word}
          stop={stop}
          at={stops?.[stop] ?? 0}
          place={place}
          height={height}
          letters={letters}
        />
      ))}
    </View>
  );
}

/** The word nearest to the mark is lit, at every moment. */
const Word = memo(function Word({
  word,
  stop,
  at,
  place,
  height,
  letters,
}: {
  word: string;
  stop: number;
  at: number;
  place: SharedValue<number>;
  height: number;
  letters: number;
}) {
  const accent = useAccent();
  const lit = useAnimatedStyle(() => ({ opacity: chosenness(stop, place.value) }));
  const text = [styles.letters, { fontSize: letters, lineHeight: height }];
  return (
    <View style={[styles.word, { transform: [{ translateX: at }, { translateX: '-50%' }] }]}>
      <Txt numberOfLines={1} allowFontScaling={false} style={[text, styles.aside]}>
        {word}
      </Txt>
      <Animated.View style={[StyleSheet.absoluteFill, lit]}>
        <Txt numberOfLines={1} allowFontScaling={false} style={[text, { color: accent }]}>
          {word}
        </Txt>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { position: 'absolute', top: 0 },
  ticks: { marginLeft: -1 },
  /** Room for all of them on one line. */
  words: { width: 8000 },
  word: { position: 'absolute', left: 0, top: 0 },
  letters: { fontFamily: FONT.regular, letterSpacing: -0.3 },
  aside: { color: COLOR.faint },
  // The page behind it is black, so the ends of the band go out in black.
  edge: { position: 'absolute', top: 0, bottom: 0, width: '26%' },
  left: { left: 0, experimental_backgroundImage: 'linear-gradient(to right, #000 6%, rgba(0,0,0,0))' },
  right: { right: 0, experimental_backgroundImage: 'linear-gradient(to left, #000 6%, rgba(0,0,0,0))' },
});
