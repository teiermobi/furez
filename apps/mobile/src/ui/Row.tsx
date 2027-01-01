import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from './Icon';
import { Mark, Press } from './Press';
import { Surface } from './Surface';
import { COLOR, MARGIN, useAccent } from './theme';
import { Txt } from './Txt';

/** From the edge of a surface to what lies on it. */
export const INSIDE = 22;
const Inside = createContext(false);
/** What a row keeps free to both sides, on a surface and on the black of a page. */
export const useRowEdge = (): number => (useContext(Inside) ? INSIDE : MARGIN);

/** Rows that belong together lie on one surface. */
export function Group({ children }: { children: ReactNode }) {
  return (
    <Inside.Provider value>
      <Surface style={styles.group}>{children}</Surface>
    </Inside.Provider>
  );
}

/** One line of a list as in the camera's menu: what it is, what it is set to, and whether it leads on. */
export function Row({
  label,
  value,
  open = false,
  news = false,
  leads = false,
  disabled = false,
  onPress,
  hint,
}: {
  label: string;
  value?: string | undefined;
  /** Shows more below itself: gets the mark and the accent. */
  open?: boolean;
  /** Something new lies behind it. */
  news?: boolean;
  /** Leads to another page. */
  leads?: boolean;
  disabled?: boolean;
  onPress?: (() => void) | undefined;
  hint?: string | undefined;
}) {
  const accent = useAccent();
  const edge = useRowEdge();
  const row = [styles.row, { paddingHorizontal: edge }];
  const content = (
    <>
      <View style={[styles.mark, { left: edge - 14 }]}>
        <Mark visible={open} />
      </View>
      <Txt kind="row" color={open ? COLOR.chalk : COLOR.plain} style={styles.label}>
        {label}
      </Txt>
      {news && <View style={[styles.news, { backgroundColor: accent }]} />}
      {value !== undefined && (
        <Txt kind="row" color={open ? accent : COLOR.dim} style={styles.value}>
          {value}
        </Txt>
      )}
      {leads && (
        <View style={styles.next}>
          <Icon name="next" size={18} color={COLOR.faint} />
        </View>
      )}
    </>
  );
  const said = value === undefined ? label : `${label}, ${value}`;
  if (!onPress)
    return (
      <View style={row} accessible accessibilityLabel={said}>
        {content}
      </View>
    );
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={said}
      accessibilityHint={hint}
      accessibilityState={leads ? { disabled } : { disabled, selected: open }}
      style={row}
    >
      {content}
    </Press>
  );
}

/** Text between the rows, on the same edge. */
export function Passage({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  const edge = useRowEdge();
  return (
    <Txt
      kind={warn ? 'body' : 'small'}
      color={warn ? COLOR.warn : COLOR.dim}
      style={[styles.passage, { paddingHorizontal: edge }]}
    >
      {children}
    </Txt>
  );
}

const styles = StyleSheet.create({
  group: { marginBottom: 10, paddingVertical: 5 },
  row: {
    minHeight: 56,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  mark: { position: 'absolute' },
  label: { flexShrink: 1, marginRight: 16 },
  news: { width: 7, height: 7, borderRadius: 3.5, marginLeft: -4 },
  value: { flex: 1, textAlign: 'right' },
  next: { marginLeft: 'auto', paddingLeft: 10, marginRight: -4 },
  passage: { paddingVertical: 10 },
});
