import type { RecipeSettings } from '@frs/domain';
import { useState, type Ref } from 'react';
import { ScrollView, StyleSheet, View, type ViewInstance } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import {
  pointText,
  withChoice,
  withNumber,
  withPoint,
  type Control,
  type Plane,
  type Scaled,
} from '../core/controls';
import { useStrings } from '../state/library';
import { Choices } from './Choices';
import { CARD_MARGIN, fitting, type RecipeLayout, type Single } from './layout';
import { Level } from './Level';
import { PlaneField } from './PlaneField';
import { Surface } from './Surface';
import { COLOR, FADE_MS, MARGIN, SOFT, useAccent } from './theme';
import { Txt } from './Txt';

/** How a setting hands over what someone has done. */
export interface Hands {
  /** Under the finger: only the photo goes along. */
  show: (settings: RecipeSettings) => void;
  /** Done: the recipe has it. `joined` belongs to the change just before it, `shown` is on the photo already. */
  set: (settings: RecipeSettings, how: { joined?: string; shown?: boolean }) => void;
}

/** One setting with everything it can be. Nothing else on the page takes a finger. */
export function Setting({
  heading,
  control,
  settings,
  layout: { small, grown, width: page, overview },
  single,
  hands: { show, set },
}: {
  heading: Ref<ViewInstance>;
  control: Control;
  settings: RecipeSettings;
  layout: RecipeLayout;
  single: Single;
  hands: Hands;
}) {
  const accent = useAccent();
  const t = useStrings();
  const width = page - 2 * MARGIN;
  /** The point under the finger. */
  const [point, setPoint] = useState<{ x: number; y: number }>();

  const level = (scaled: Scaled) => (
    <Level
      key={scaled.id}
      scaled={scaled}
      width={width}
      small={small}
      letters={grown}
      onShow={(value) => {
        show(withNumber(settings, scaled.id, value));
      }}
      onSet={(value, shown) => {
        set(withNumber(settings, scaled.id, value), { joined: scaled.id, shown });
      }}
    />
  );
  const field = (plane: Plane) => (
    <Surface style={{ height: single.row }}>
      <PlaneField
        key={plane.id}
        plane={plane}
        width={page - 2 * CARD_MARGIN}
        height={single.row}
        letters={Math.min(1.2, grown)}
        onMove={(x, y) => {
          setPoint({ x, y });
          show(withPoint(settings, plane.id, x, y));
        }}
        onEnd={(x, y, shown) => {
          setPoint(undefined);
          if (x !== plane.x || y !== plane.y)
            set(withPoint(settings, plane.id, x, y), shown ? { shown } : { joined: plane.id });
        }}
      />
    </Surface>
  );
  const height = single.bottom - single.top;
  return (
    <ScrollView
      scrollEnabled={single.scrolls}
      alwaysBounceVertical={false}
      indicatorStyle="white"
      style={{ height }}
      contentContainerStyle={single.scrolls && styles.more}
    >
      <View style={[styles.head, { height: single.head }]}>
        <View ref={heading} accessible accessibilityRole="header" accessibilityLabel={control.label}>
          <Txt
            allowFontScaling={false}
            color={COLOR.chalk}
            style={[styles.heading, { fontSize: (small ? 21 : 23) * Math.min(1.2, grown) }]}
          >
            {control.label}
          </Txt>
        </View>
        {control.kind === 'plane' && (
          <Txt
            allowFontScaling={false}
            numberOfLines={1}
            style={[
              styles.heading,
              { color: accent, fontSize: fitting(control.value, width / 2, (small ? 21 : 23) * grown, 17) },
            ]}
          >
            {point ? pointText(control.id, point.x, point.y, t) : control.value}
          </Txt>
        )}
      </View>
      {control.kind === 'number' && (
        <Surface style={[styles.level, { paddingVertical: single.air }]}>{level(control.scaled)}</Surface>
      )}
      {control.kind === 'plane' && field(control)}
      {control.kind === 'words' && (
        <>
          <Choices
            columns={control.columns}
            chosen={control.chosen}
            width={page - 2 * CARD_MARGIN}
            air={single.air}
            row={single.row}
            letters={grown}
            onChoose={(choice) => {
              set(withChoice(settings, control.id, choice), {});
            }}
          />
          {control.scaled && (
            <Animated.View
              entering={FadeIn.duration(FADE_MS)}
              exiting={FadeOut.duration(FADE_MS)}
              style={{ paddingTop: overview.gap }}
            >
              {single.under > 0 ? (
                <Surface style={[styles.level, { paddingVertical: single.under }]}>
                  {level(control.scaled)}
                </Surface>
              ) : (
                <View style={styles.bare}>{level(control.scaled)}</View>
              )}
            </Animated.View>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  more: { paddingBottom: SOFT },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    paddingHorizontal: MARGIN,
  },
  heading: { lineHeight: 32, letterSpacing: -0.2 },
  level: { paddingHorizontal: MARGIN - CARD_MARGIN - StyleSheet.hairlineWidth },
  bare: { paddingHorizontal: MARGIN },
});
