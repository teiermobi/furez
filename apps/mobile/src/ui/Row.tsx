import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Icon } from './Icon';
import { Mark, Press } from './Press';
import { COLOR, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

/** One line of a list as in the camera's menu: what it is, what it is set to, and whether it leads on. */
export function Row({
  label,
  value,
  open = false,
  leads = false,
  opens = false,
  disabled = false,
  onPress,
  onReset,
  hint,
}: {
  label: string;
  value?: string | undefined;
  /** Being changed right now: gets the mark and the accent. */
  open?: boolean;
  /** Leads to another page. */
  leads?: boolean;
  /** Opens right below the line. */
  opens?: boolean;
  disabled?: boolean;
  /** Told whether the finger was on the value. */
  onPress?: ((onValue: boolean) => void) | undefined;
  /** Two taps on the value; VoiceOver offers it by name. */
  onReset?: { label: string; run: () => void } | undefined;
  hint?: string;
}) {
  const accent = useAccent();
  const { width } = useWindowDimensions();
  const content = (
    <>
      <View style={styles.mark}>
        <Mark visible={open} />
      </View>
      <Txt kind="row" color={open ? COLOR.chalk : COLOR.plain} style={styles.label}>
        {label}
      </Txt>
      {value !== undefined && (
        <Txt kind="row" color={open ? accent : COLOR.dim} style={styles.value}>
          {value}
        </Txt>
      )}
      {(leads || opens) && (
        <View style={styles.next}>
          <Icon
            name={leads ? 'next' : open ? 'up' : 'down'}
            size={18}
            color={leads ? COLOR.faint : COLOR.lineStrong}
          />
        </View>
      )}
    </>
  );
  const said = value === undefined ? label : `${label}, ${value}`;
  if (!onPress)
    return (
      <View style={styles.row} accessible accessibilityLabel={said}>
        {content}
      </View>
    );
  return (
    <Press
      onPress={({ nativeEvent: { pageX } }) => {
        onPress(pageX > width / 2);
      }}
      accessibilityActions={onReset && [{ name: 'activate' }, { name: 'reset', label: onReset.label }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (actionName === 'reset') onReset?.run();
        else onPress(false);
      }}
      disabled={disabled}
      accessibilityLabel={said}
      accessibilityHint={hint}
      accessibilityState={leads ? { disabled } : { disabled, selected: open }}
      style={styles.row}
    >
      {content}
    </Press>
  );
}

/** Text between the rows, on the same edge. */
export function Passage({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return (
    <Txt kind={warn ? 'body' : 'small'} color={warn ? COLOR.warn : COLOR.dim} style={styles.passage}>
      {children}
    </Txt>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    paddingHorizontal: MARGIN,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  mark: { position: 'absolute', left: MARGIN - 14 },
  label: { flexShrink: 1, marginRight: 16 },
  value: { flex: 1, textAlign: 'right' },
  next: { marginLeft: 'auto', paddingLeft: 10, marginRight: -4 },
  passage: { paddingHorizontal: MARGIN, paddingVertical: 10 },
});
