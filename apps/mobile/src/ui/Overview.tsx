import type { RecipeSettings } from '@frs/domain';
import { memo, useEffect, type ReactNode, type Ref } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { SoftEdges } from '../../modules/dial-touch';
import type { Control, Level } from '../core/controls';
import type { RowId } from '../core/describe';
import { shareOf } from '../core/scale';
import { useStrings } from '../state/library';
import { Colours, COLOURS } from './Colours';
import { CARD_MARGIN, fitting, type RecipeLayout } from './layout';
import { Press } from './Press';
import { Surface } from './Surface';
import { COLOR, FADE_MS, SOFT, useAccent } from './theme';
import { Txt } from './Txt';

const NO_ENDS: [number, number] = [0, 0];
const ENDS: [number, number] = [0, SOFT];

/** Inside a surface, and from the edge of a cell to its words. */
const SIDE = 8;
const INDENT = 12;

/**
 * A whole recipe at a glance: its film with the colours it makes, every word, and every number on a scale of its own, side
 * by side. What nobody has changed steps back, so that the rest tells what the recipe is. A tap leads to one of them.
 */
export const Overview = memo(function Overview({
  controls,
  settings,
  layout,
  last,
  onOpen,
}: {
  controls: readonly Control[];
  settings: RecipeSettings;
  layout: RecipeLayout;
  /** The setting someone has just come back from, for VoiceOver. */
  last: { id: RowId | undefined; ref: Ref<ViewInstance> };
  onOpen: (id: RowId) => void;
}) {
  const t = useStrings();
  const { small, grown, width, overview } = layout;
  const [film, ...others] = controls;
  const levels = others.filter((control): control is Level => control.kind === 'number');
  const words = others.filter((control) => control.kind !== 'number');
  const seen = overview.bottom - overview.top;
  const scrolls = overview.height > seen;
  const inside = width - 2 * CARD_MARGIN - 2 * SIDE;
  // Four words stand better in two pairs than three and one.
  const columns = words.length === 4 ? 2 : overview.columns;
  const rows = Array.from({ length: Math.ceil(words.length / columns) }, (_, at) =>
    words.slice(at * columns, (at + 1) * columns),
  );
  const room = inside / columns - INDENT - 6;
  const named = (control: Control): string => t.values.short[control.id] ?? control.label;
  const label = {
    // The longest of them says how large they all are.
    fontSize: Math.min(...words.map((one) => fitting(named(one), room, (small ? 12 : 12.5) * grown, 11))),
    lineHeight: 15 * grown,
  };

  const cell = (control: Control, style: StyleProp<ViewStyle>, children: ReactNode) => (
    <Press
      key={control.id}
      ref={control.id === last.id ? last.ref : undefined}
      accessibilityLabel={`${control.label}, ${control.value}`}
      onPress={() => {
        onOpen(control.id);
      }}
      style={style}
    >
      {children}
    </Press>
  );
  return (
    <SoftEdges ends={scrolls ? ENDS : NO_ENDS} style={{ height: seen }}>
      <ScrollView
        scrollEnabled={scrolls}
        alwaysBounceVertical={false}
        indicatorStyle="white"
        contentContainerStyle={[{ gap: overview.gap }, scrolls && styles.more]}
      >
        <Surface style={[styles.surface, { paddingVertical: overview.pad }]}>
          {film &&
            cell(
              film,
              [styles.film, { height: overview.film }],
              <>
                <View style={styles.words}>
                  <Txt allowFontScaling={false} numberOfLines={1} color={COLOR.dim} style={label}>
                    {film.label}
                  </Txt>
                  <Txt
                    allowFontScaling={false}
                    numberOfLines={1}
                    color={film.touched ? COLOR.chalk : COLOR.plain}
                    style={{
                      fontSize: fitting(film.value, inside - 2 * INDENT - COLOURS - 14, 21 * grown, 15),
                      lineHeight: 26 * grown,
                      letterSpacing: -0.2,
                    }}
                  >
                    {film.value}
                  </Txt>
                </View>
                <Colours settings={settings} />
              </>,
            )}
          {rows.map((row) => (
            <View key={row[0]?.id} style={styles.row}>
              {row.map((control) =>
                cell(
                  control,
                  [styles.cell, { height: overview.cell }],
                  <>
                    <Txt allowFontScaling={false} numberOfLines={1} color={COLOR.dim} style={label}>
                      {named(control)}
                    </Txt>
                    <Txt
                      allowFontScaling={false}
                      numberOfLines={1}
                      color={control.touched ? COLOR.chalk : COLOR.faint}
                      style={{
                        fontSize: fitting(control.value, room + 4, (small ? 16.5 : 17.5) * grown, 12),
                        lineHeight: (small ? 21 : 23) * grown,
                      }}
                    >
                      {control.value}
                    </Txt>
                  </>,
                ),
              )}
              {/* What stands alone stays under the one above it. */}
              {Array.from({ length: columns - row.length }, (_, at) => (
                <View key={at} style={styles.cell} />
              ))}
            </View>
          ))}
        </Surface>
        <Surface style={[styles.surface, styles.levels, { height: overview.levels }]}>
          {levels.map((control) =>
            cell(
              control,
              styles.level,
              <Gauge
                control={control}
                label={named(control)}
                room={inside / levels.length - 4}
                height={overview.levels - 2 * LEVEL_PAD - 2 * LEVEL_GAP - (NUMBER + NAME) * grown}
                small={small}
                grown={grown}
              />,
            ),
          )}
        </Surface>
      </ScrollView>
    </SoftEdges>
  );
});

/** A number, and where it lies between the least and the most. */
function Gauge({
  control: { scaled, value, touched },
  label,
  room,
  height,
  small,
  grown,
}: {
  control: Level;
  label: string;
  room: number;
  height: number;
  small: boolean;
  grown: number;
}) {
  const accent = useAccent();
  const { scale, number, zero } = scaled;
  const long = height - THICK;
  const along = (of: number): number => THICK / 2 + (1 - shareOf(scale, of)) * long;
  const place = useSharedValue(along(number));
  const to = along(number);
  useEffect(() => {
    place.value = withTiming(to, { duration: FADE_MS, reduceMotion: ReduceMotion.Never });
  }, [place, to]);
  const mark = useAnimatedStyle(() => ({ transform: [{ translateY: place.value - THICK / 2 }] }));
  const line = (of: number, length: number): string => `M${(WIDE - length) / 2} ${along(of)}h${length}`;
  const stops: number[] = [];
  for (let stop = Math.ceil(scale.min); stop <= scale.max; stop++) if (stop !== zero) stops.push(stop);
  return (
    <>
      <Txt
        allowFontScaling={false}
        numberOfLines={1}
        color={touched ? COLOR.chalk : COLOR.faint}
        style={{
          fontSize: fitting(value, room, (small ? 17 : 18.5) * grown, 12),
          lineHeight: NUMBER * grown,
        }}
      >
        {value}
      </Txt>
      <View style={{ width: WIDE, height }}>
        <Svg width={WIDE} height={height}>
          <Path
            d={stops.map((stop) => line(stop, STOP)).join('')}
            stroke={COLOR.lineStrong}
            strokeWidth={1}
            strokeLinecap="round"
          />
          {zero !== undefined && (
            <Path d={line(zero, ZERO)} stroke={COLOR.dim} strokeWidth={1} strokeLinecap="round" />
          )}
        </Svg>
        <Animated.View
          style={[styles.mark, { backgroundColor: touched ? accent : COLOR.faint }, mark]}
          pointerEvents="none"
        />
      </View>
      <Txt
        allowFontScaling={false}
        numberOfLines={1}
        color={COLOR.dim}
        style={{ fontSize: fitting(label, room, 12 * grown, 10), lineHeight: NAME * grown }}
      >
        {label}
      </Txt>
    </>
  );
}

/** The scale of a number: how wide its stops, its middle and its mark are. */
const WIDE = 28;
const STOP = 11;
const ZERO = 18;
const THICK = 2.5;
const LEVEL_PAD = 12;
const LEVEL_GAP = 9;
const NUMBER = 23;
const NAME = 15;

const styles = StyleSheet.create({
  more: { paddingBottom: SOFT },
  surface: { paddingHorizontal: SIDE },
  film: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: INDENT },
  words: { flex: 1 },
  row: { flexDirection: 'row' },
  cell: { flex: 1, justifyContent: 'center', paddingLeft: INDENT },
  levels: { flexDirection: 'row', paddingVertical: LEVEL_PAD },
  level: { flex: 1, alignItems: 'center', gap: LEVEL_GAP },
  mark: { position: 'absolute', left: 0, right: 0, height: THICK, borderRadius: THICK / 2 },
});
