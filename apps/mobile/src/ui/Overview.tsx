import { memo, type Ref } from 'react';
import { ScrollView, StyleSheet, View, type ViewInstance } from 'react-native';
import { SoftEdges } from '../../modules/dial-touch';
import type { Control } from '../core/controls';
import type { RowId } from '../core/describe';
import { fitting, type RecipeLayout } from './layout';
import { Press } from './Press';
import { COLOR, MARGIN, SOFT } from './theme';
import { Txt } from './Txt';

/** Between the two columns. */
const GAP = 14;
const NO_ENDS: [number, number] = [0, 0];
const ENDS: [number, number] = [0, SOFT];

/** All settings of a recipe at once. What nobody has changed steps back, so that the rest tells what the recipe is. */
export const Overview = memo(function Overview({
  controls,
  layout: { small, grown, photo, overview },
  last,
  onOpen,
}: {
  controls: readonly Control[];
  layout: RecipeLayout;
  /** The setting someone has just come back from, for VoiceOver. */
  last: { id: RowId | undefined; ref: Ref<ViewInstance> };
  onOpen: (id: RowId) => void;
}) {
  const [film, ...others] = controls;
  const pairs = others.flatMap((_, at) => (at % 2 === 0 ? [others.slice(at, at + 2)] : []));
  const height = overview.bottom - overview.top;
  const scrolls = overview.film + pairs.length * overview.row > height;
  const value = (small ? 19 : 20.5) * grown;
  const half = (photo.width - 2 * MARGIN - GAP) / 2;
  const label = {
    // The longest of them says how large they all are.
    fontSize: Math.min(...others.map((one) => fitting(one.label, half, (small ? 13 : 14) * grown, 11))),
    lineHeight: (small ? 16 : 17) * grown,
  };

  const cell = (control: Control, children: React.ReactNode, style: object) => (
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
    <SoftEdges ends={scrolls ? ENDS : NO_ENDS} style={{ height }}>
      <ScrollView
        scrollEnabled={scrolls}
        alwaysBounceVertical={false}
        indicatorStyle="white"
        contentContainerStyle={[styles.all, scrolls && styles.more]}
      >
        {film &&
          cell(
            film,
            <>
              <Txt
                allowFontScaling={false}
                color={COLOR.dim}
                style={{ fontSize: 17 * grown, lineHeight: 24 * grown }}
              >
                {film.label}
              </Txt>
              <Txt
                allowFontScaling={false}
                numberOfLines={1}
                color={film.touched ? COLOR.chalk : COLOR.faint}
                style={[
                  styles.film,
                  {
                    fontSize: fitting(film.value, half + GAP, 22 * grown, 16),
                    lineHeight: 28 * grown,
                  },
                ]}
              >
                {film.value}
              </Txt>
            </>,
            [styles.first, { height: overview.film }],
          )}
        {pairs.map((pair) => (
          <View key={pair[0]?.id} style={[styles.pair, { height: overview.row }]}>
            {pair.map((control) =>
              cell(
                control,
                <>
                  <Txt allowFontScaling={false} numberOfLines={1} color={COLOR.dim} style={label}>
                    {control.label}
                  </Txt>
                  <Txt
                    allowFontScaling={false}
                    numberOfLines={1}
                    color={control.touched ? COLOR.chalk : COLOR.faint}
                    style={{
                      fontSize: fitting(control.value, half, value, 14),
                      lineHeight: (small ? 23 : 25) * grown,
                    }}
                  >
                    {control.value}
                  </Txt>
                </>,
                styles.cell,
              ),
            )}
          </View>
        ))}
      </ScrollView>
    </SoftEdges>
  );
});

const styles = StyleSheet.create({
  all: { paddingHorizontal: MARGIN },
  more: { paddingBottom: SOFT },
  first: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: GAP,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLOR.lineStrong,
  },
  film: { flexShrink: 1, textAlign: 'right', letterSpacing: -0.2 },
  pair: { flexDirection: 'row', gap: GAP },
  cell: { flex: 1, justifyContent: 'center' },
});
