import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { SoftEdges } from '../../modules/dial-touch';
import { useStrings } from '../state/library';
import { BackEdge } from './BackEdge';
import { Head, HeadIcon, useEdges } from './Head';
import { COLOR, MARGIN, SOFT } from './theme';
import { Txt } from './Txt';

export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** What scrolls away runs out in the free strip under the head. */
const UNDER_HEAD = 14;
const ENDS: [number, number] = [UNDER_HEAD, 0];
const ENDS_OVER_FOOT: [number, number] = [UNDER_HEAD, SOFT];

/** A page on black: its name, what it holds, and at the foot what can be done. */
export function Screen({
  title,
  back = false,
  full = back,
  left,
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
  /** Stands where the way back stands: what ends the thing this page is about. */
  left?: ReactNode;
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
  const { head, foot: under } = useEdges(full);
  return (
    // What can be done stays in sight above the keyboard, without the room for the home bar.
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={12 - under} style={styles.page}>
      <Head
        left={back ? <HeadIcon icon="back" label={t.common.back} onPress={onBack} /> : left}
        right={corner}
      />
      <SoftEdges ends={foot ? ENDS_OVER_FOOT : ENDS} style={styles.list}>
        <ScrollView
          style={styles.space}
          contentContainerStyle={[styles.content, foot ? undefined : { paddingBottom: under }]}
          scrollIndicatorInsets={{ top: UNDER_HEAD, bottom: foot ? 0 : under }}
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
      </SoftEdges>
      {back && <BackEdge onBack={onBack} top={head} />}
      {Boolean(foot) && <View style={[styles.foot, { paddingBottom: under }]}>{foot}</View>}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLOR.black },
  space: { flex: 1 },
  list: { flex: 1, marginTop: -UNDER_HEAD },
  content: { flexGrow: 1, paddingTop: UNDER_HEAD, paddingBottom: SOFT },
  picture: { flexGrow: 1, minHeight: 190, alignItems: 'center', justifyContent: 'center', paddingBottom: 20 },
  above: { paddingHorizontal: MARGIN, paddingBottom: 6 },
  title: { paddingHorizontal: MARGIN, paddingBottom: 14 },
  foot: { paddingHorizontal: MARGIN, paddingTop: 12, gap: 4 },
});
