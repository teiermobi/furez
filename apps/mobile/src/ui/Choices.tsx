import { StyleSheet, View } from 'react-native';
import { tick } from '../../modules/dial-touch';
import type { Choice } from '../core/controls';
import { fitting } from './layout';
import { Mark, Press } from './Press';
import { COLOR, useAccent } from './theme';
import { Txt } from './Txt';

const GAP = 14;
/** The mark, and the air behind it. */
const INDENT = 13;

/** Every word a setting knows. A tap chooses, and the page stays: the photo shows what it does. */
export function Choices({
  columns,
  chosen,
  width,
  row,
  letters,
  onChoose,
}: {
  columns: readonly (readonly Choice[])[];
  chosen: number;
  width: number;
  row: number;
  letters: number;
  onChoose: (choice: number) => void;
}) {
  const accent = useAccent();
  const room = (width - (columns.length - 1) * GAP) / columns.length - INDENT;
  // One size for all of them, so that none seems to matter less.
  const longest = columns.flat().reduce((most, { word }) => (word.length > most.length ? word : most), '');
  const fontSize = fitting(longest, room, (row < 38 ? 18 : row < 42 ? 19 : 20.5) * letters, 13);
  return (
    <View style={styles.columns} accessibilityRole="radiogroup">
      {columns.map((column, at) => (
        <View key={at} style={styles.column}>
          {column.map(({ choice, word }) => {
            const on = choice === chosen;
            return (
              <Press
                key={choice}
                accessibilityRole="radio"
                accessibilityLabel={word}
                accessibilityState={{ selected: on }}
                onPress={() => {
                  if (on) return;
                  tick();
                  onChoose(choice);
                }}
                style={[styles.word, { height: row }]}
              >
                <View style={styles.mark}>
                  <Mark height={22} visible={on} />
                </View>
                <Txt
                  allowFontScaling={false}
                  numberOfLines={1}
                  color={on ? accent : COLOR.chalk}
                  style={[styles.text, { fontSize }]}
                >
                  {word}
                </Txt>
              </Press>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row', gap: GAP },
  column: { flex: 1 },
  word: { flexDirection: 'row', alignItems: 'center' },
  mark: { width: INDENT },
  text: { flexShrink: 1 },
});
