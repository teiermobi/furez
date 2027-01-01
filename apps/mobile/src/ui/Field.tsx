import { StyleSheet, TextInput, View } from 'react-native';
import { useRowEdge } from './Row';
import { COLOR, FONT, LARGEST_TEXT } from './theme';
import { Txt } from './Txt';

const LONGEST = 60;
const LONGEST_TEXT = 4000;

/** A line of a list whose value is written by hand; a long one stands below its name. */
export function Field({
  label,
  value,
  placeholder,
  onChange,
  long = false,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  long?: boolean;
}) {
  const edge = useRowEdge();
  return (
    <View style={[styles.row, { paddingHorizontal: edge }, long && styles.stacked]}>
      <Txt kind="row" color={COLOR.plain} accessible={false}>
        {label}
      </Txt>
      <TextInput
        value={value}
        onChangeText={onChange}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={COLOR.faint}
        multiline={long}
        scrollEnabled={false}
        maxLength={long ? LONGEST_TEXT : LONGEST}
        maxFontSizeMultiplier={LARGEST_TEXT}
        returnKeyType={long ? undefined : 'done'}
        selectionColor={COLOR.chalk}
        keyboardAppearance="dark"
        style={[styles.input, long ? styles.long : styles.short]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 20 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 4, paddingTop: 14 },
  input: { fontFamily: FONT.regular, color: COLOR.dim },
  short: { flex: 1, minHeight: 56, fontSize: 19, textAlign: 'right' },
  long: { fontSize: 17, lineHeight: 25, minHeight: 78, paddingTop: 4, textAlignVertical: 'top' },
});
