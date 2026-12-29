import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStrings } from '../state/library';
import { Press } from './Press';
import { COLOR, MARGIN } from './theme';
import { Txt } from './Txt';

export interface Choice {
  label: string;
  warn?: boolean;
  run: () => void;
}

/** What else can be done here, over the page and gone with a tap beside it. */
export function Sheet({
  open,
  onClose,
  choices,
}: {
  open: boolean;
  onClose: () => void;
  choices: readonly Choice[];
}) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  const item = (label: string, color: string, run: () => void): ReactNode => (
    <Press key={label} accessibilityLabel={label} onPress={run} style={styles.item}>
      <Txt kind="row" color={color}>
        {label}
      </Txt>
    </Press>
  );
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.behind} onPress={onClose} accessible={false} />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]} accessibilityViewIsModal>
        {choices.map(({ label, warn, run }) =>
          item(label, warn ? COLOR.warn : COLOR.chalk, () => {
            onClose();
            run();
          }),
        )}
        {item(t.common.cancel, COLOR.dim, onClose)}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  behind: { flex: 1, backgroundColor: 'rgba(0,0,0,0.62)' },
  sheet: {
    backgroundColor: COLOR.black,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLOR.lineStrong,
  },
  item: { minHeight: 56, justifyContent: 'center', paddingHorizontal: MARGIN },
});
