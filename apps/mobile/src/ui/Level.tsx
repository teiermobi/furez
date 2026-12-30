import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { firmTick, prepareTicks, tick } from '../../modules/dial-touch';
import { numberText, type Scaled } from '../core/controls';
import { stepFrom } from '../core/scale';
import { useStrings } from '../state/library';
import { Icon } from './Icon';
import { fitting, ROUND, scaleSize } from './layout';
import { Press } from './Press';
import { Scale } from './Scale';
import { COLOR, FONT, useAccent } from './theme';
import { Txt } from './Txt';

const LARGEST = 52;
/** A finger that stays goes on, slowly enough to let go in time. */
const HOLD_MS = 420;
const REPEAT_MS = 240;

/** A number: one step down, one step up, and below them the whole scale. */
export function Level({
  scaled,
  width,
  small,
  letters,
  onShow,
  onSet,
}: {
  scaled: Scaled;
  width: number;
  small: boolean;
  letters: number;
  /** The photo goes along while the finger is still on the scale. */
  onShow: (value: number) => void;
  /** `shown` when the photo is there already. */
  onSet: (value: number, shown: boolean) => void;
}) {
  const t = useStrings();
  const accent = useAccent();
  const { id, label, number, steps, zero } = scaled;
  /** Under the finger, before it is the recipe's. */
  const [live, setLive] = useState<number>();
  const shown = live ?? number;
  const { scale, gap } = scaleSize(small);

  const now = useRef(number);
  useEffect(() => {
    now.current = number;
  }, [number]);
  const step = (by: 1 | -1): boolean => {
    const next = stepFrom(steps, now.current, by);
    if (next === now.current) return false;
    now.current = next;
    if (next === zero) firmTick();
    else tick();
    onSet(next, false);
    return true;
  };

  const move = useCallback(
    (value: number): void => {
      setLive(value);
      onShow(value);
    },
    [onShow],
  );
  const end = useCallback(
    (value: number): void => {
      setLive(undefined);
      if (value !== now.current) onSet(value, true);
    },
    [onSet],
  );

  const words = numberText(id, shown, t);
  const room = width - 2 * ROUND - 24;
  return (
    <View style={{ gap }}>
      <View style={styles.line}>
        <Step icon="minus" label={t.recipe.less(label)} ends={shown <= steps.min} onStep={() => step(-1)} />
        <View
          style={styles.value}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ text: words }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            step(actionName === 'increment' ? 1 : -1);
          }}
        >
          <Txt
            allowFontScaling={false}
            numberOfLines={1}
            style={[styles.number, { color: accent, fontSize: fitting(words, room, LARGEST, 30) }]}
          >
            {words}
          </Txt>
        </View>
        <Step icon="plus" label={t.recipe.more(label)} ends={shown >= steps.max} onStep={() => step(1)} />
      </View>
      <Scale
        scaled={scaled}
        shown={shown}
        width={width}
        height={scale}
        letters={Math.min(1.15, letters)}
        onMove={move}
        onEnd={end}
      />
    </View>
  );
}

/** A tap is one step. Holding repeats it until the end, or until the finger leaves. */
function Step({
  icon,
  label,
  ends,
  onStep,
}: {
  icon: 'minus' | 'plus';
  label: string;
  /** There is no further step. */
  ends: boolean;
  /** False when nothing has moved. */
  onStep: () => boolean;
}) {
  const repeats = useRef<ReturnType<typeof setInterval>>(undefined);
  const go = useRef(onStep);
  useEffect(() => {
    go.current = onStep;
  });
  const stop = useCallback((): void => {
    clearInterval(repeats.current);
  }, []);
  useEffect(() => stop, [stop]);
  return (
    <Press
      accessibilityLabel={label}
      disabled={ends}
      delayLongPress={HOLD_MS}
      onPressIn={prepareTicks}
      onPress={() => {
        go.current();
      }}
      onLongPress={() => {
        go.current();
        stop();
        repeats.current = setInterval(() => {
          if (!go.current()) stop();
        }, REPEAT_MS);
      }}
      onPressOut={stop}
      style={styles.round}
    >
      <Icon name={icon} size={28} color={COLOR.chalk} line={1.5} />
    </Press>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', height: ROUND },
  round: {
    width: ROUND,
    height: ROUND,
    borderRadius: ROUND / 2,
    borderWidth: 1,
    borderColor: COLOR.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: { flex: 1, height: ROUND, alignItems: 'center', justifyContent: 'center' },
  number: { fontFamily: FONT.regular, lineHeight: ROUND, letterSpacing: -1 },
});
