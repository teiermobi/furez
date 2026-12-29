import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStrings } from '../state/library';
import { IconButton } from './Press';
import { COLOR, MARGIN } from './theme';
import { Txt } from './Txt';

export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** A page on black: its name, what it holds, and at the foot what can be done. */
export function Screen({
  title,
  back = false,
  full = back,
  corner,
  foot,
  picture,
  above,
  onBack = goBack,
  children,
}: {
  title: string;
  /** A page on top of another one; the places of the bar have no way back. */
  back?: boolean;
  /** Covers the bar with the places. */
  full?: boolean;
  corner?: ReactNode;
  foot?: ReactNode;
  /** A drawing in the upper half. The words then stand above the button, where the thumb is. */
  picture?: ReactNode;
  /** A small word over the title: which step this is. */
  above?: string | undefined;
  onBack?: () => void;
  children?: ReactNode;
}) {
  const t = useStrings();
  const insets = useSafeAreaInsets();
  // In a place of the bar the room at the bottom counts the bar as well.
  const under = full ? Math.max(insets.bottom, 20) : insets.bottom + 14;
  return (
    // What can be done stays in sight above the keyboard, without the room for the home bar.
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={12 - under}
      style={[styles.page, { paddingTop: insets.top }]}
    >
      <View style={styles.bar}>
        {back && <IconButton icon="back" label={t.common.back} onPress={onBack} />}
        <View style={styles.space} />
        {corner}
      </View>
      <ScrollView
        style={styles.space}
        contentContainerStyle={[styles.content, foot ? undefined : { paddingBottom: under + 18 }]}
        scrollIndicatorInsets={foot ? undefined : { bottom: under }}
        automaticallyAdjustsScrollIndicatorInsets={false}
        alwaysBounceVertical={!picture}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        indicatorStyle="white"
      >
        {Boolean(picture) && <View style={styles.picture}>{picture}</View>}
        {above !== undefined && (
          <Txt kind="small" style={styles.above}>
            {above}
          </Txt>
        )}
        <Txt kind="title" style={styles.title}>
          {title}
        </Txt>
        {children}
      </ScrollView>
      {Boolean(foot) && <View style={[styles.foot, { paddingBottom: under }]}>{foot}</View>}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: MARGIN - 14 },
  space: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 24 },
  picture: { flexGrow: 1, minHeight: 190, alignItems: 'center', justifyContent: 'center', paddingBottom: 20 },
  above: { paddingHorizontal: MARGIN, paddingBottom: 6 },
  title: { paddingHorizontal: MARGIN, paddingBottom: 14 },
  foot: { paddingHorizontal: MARGIN, paddingTop: 12, gap: 4 },
});
