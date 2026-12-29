import { StyleSheet, View } from 'react-native';
import { Mark, Press } from './Press';
import { COLOR, MARGIN, TARGET, useAccent } from './theme';
import { Txt } from './Txt';

/** One of a few, as words: the mark and the accent show which one holds. */
export function Words<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { id: T; name: string }[];
  value: T | undefined;
  onChange: (id: T) => void;
  /** Shown where several choices stand under one row. */
  label?: string;
}) {
  const accent = useAccent();
  return (
    <View style={styles.whole} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {label !== undefined && <Txt kind="small">{label}</Txt>}
      <View style={styles.words}>
        {options.map(({ id, name }) => {
          const here = id === value;
          return (
            <Press
              key={id}
              accessibilityLabel={name}
              accessibilityState={{ selected: here }}
              onPress={() => {
                if (!here) onChange(id);
              }}
              style={styles.word}
            >
              <Mark height={18} visible={here} />
              <Txt kind="body" color={here ? accent : COLOR.plain}>
                {name}
              </Txt>
            </Press>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  whole: { paddingHorizontal: MARGIN, paddingBottom: 14 },
  words: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, marginLeft: -11 },
  word: { minHeight: TARGET, flexDirection: 'row', alignItems: 'center', gap: 8.5 },
});
