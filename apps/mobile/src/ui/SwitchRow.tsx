import { StyleSheet, Switch, View } from 'react-native';
import { COLOR, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

/** Something that is on or off, and what that means. */
export function SwitchRow({
  label,
  hint,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  hint: string;
  value: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const accent = useAccent();
  return (
    <View style={styles.row}>
      <View style={styles.words}>
        <Txt kind="row" color={COLOR.plain}>
          {label}
        </Txt>
        <Txt kind="small">{hint}</Txt>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        accessibilityLabel={label}
        accessibilityHint={hint}
        trackColor={{ true: accent, false: COLOR.line }}
        thumbColor={COLOR.chalk}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: MARGIN,
    paddingVertical: 10,
  },
  words: { flex: 1 },
});
