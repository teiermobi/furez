import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { moment } from '../../core/describe';
import { cameraPage, type CameraPage } from '../../core/flow';
import { targetText } from '../../core/reasons';
import type { Strings } from '../../i18n/strings';
import {
  carry,
  compare,
  connect,
  disconnect,
  forgetError,
  leave,
  look,
  readSlots,
  recover,
  search,
  tryOut,
  useCamera,
} from '../../state/camera';
import { recipeOf, useStrings } from '../../state/library';
import { Button, IconButton, Press } from '../../ui/Press';
import { Passage, Row } from '../../ui/Row';
import { Screen } from '../../ui/Screen';
import { TransferSteps, WorkingLine } from '../../ui/Steps';
import { COLOR, FADE_MS, MARGIN } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

/** How often the page looks whether the camera is still there. */
const LOOK_MS = 1500;
const AWAKE = 'camera';

/**
 * The way to the camera, one page after the other: connect, trial, off and on, compare, and then its three slots. The
 * order is that of BluetoothService, which refuses everything out of turn.
 */
export default function CameraPlace() {
  const state = useCamera();
  const { work, available, overview, interrupted, trialReturned, error } = state;
  const page = cameraPage({
    available,
    overview,
    interrupted: interrupted !== undefined,
    work,
    trialReturned,
  });
  const { slots } = state;

  useFocusEffect(
    useCallback(() => {
      const timer = setInterval(() => void look(), LOOK_MS);
      return () => {
        clearInterval(timer);
      };
    }, []),
  );
  useEffect(() => {
    if (work === undefined) return;
    void activateKeepAwakeAsync(AWAKE);
    return () => {
      void deactivateKeepAwake(AWAKE);
    };
  }, [work]);
  useEffect(() => {
    if (page === 'ready' && !slots && work === undefined && error === undefined) void readSlots();
  }, [page, slots, work, error]);

  return (
    <Animated.View key={page} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
      <Page page={page} />
    </Animated.View>
  );
}

function Page({ page }: { page: CameraPage }) {
  const t = useStrings();
  const { work, step, error, found, slots, overview, interrupted, carrying, backups, powerCycle } =
    useCamera();
  const c = t.camera;
  const connected = overview?.state.camera ?? undefined;
  const failure = error !== undefined && work === undefined && <Passage warn>{error}</Passage>;
  const stored = backups.length > 0 && (
    <Row
      label={t.backups.title}
      leads
      onPress={() => {
        router.push('/backups');
      }}
    />
  );
  const letGo = connected && (
    <Press accessibilityLabel={c.disconnect} onPress={() => void disconnect()} style={styles.corner}>
      <Txt kind="body" color={COLOR.dim}>
        {c.disconnect}
      </Txt>
    </Press>
  );

  switch (page) {
    case 'unavailable':
      return (
        <Screen title={c.unavailableTitle}>
          <Text>{c.unavailableText}</Text>
        </Screen>
      );

    case 'start':
    case 'switchOn': {
      const first = page === 'start';
      const label = work === 'search' ? c.searching : first ? c.search : c.onAgain;
      return (
        <Screen
          title={first ? c.connectTitle : c.offTitle}
          foot={<Button label={label} disabled={work !== undefined} onPress={() => void search()} />}
        >
          <Text>{first ? c.connectText : c.onText}</Text>
          {failure}
          {found?.length === 0 && work === undefined && error === undefined && (
            <Passage warn>{c.none}</Passage>
          )}
          {found?.map((camera) => (
            <Row
              key={camera.id}
              label={c.connectTo(camera.model)}
              leads
              onPress={() => void connect(camera.id)}
            />
          ))}
          {first && (
            <View style={styles.steps}>
              {c.steps.map((text, index) => (
                <View key={text} style={styles.step}>
                  <Txt kind="row" color={COLOR.faint} style={styles.number} accessible={false}>
                    {index + 1}
                  </Txt>
                  <Txt style={styles.grow}>{text}</Txt>
                </View>
              ))}
            </View>
          )}
          {first && <Passage>{c.onlyFor}</Passage>}
          {stored}
        </Screen>
      );
    }

    case 'pairing':
      return (
        <Screen title={c.pairingTitle}>
          <Text>{c.pairingText}</Text>
          <WorkingLine text={c.working.connect} />
        </Screen>
      );

    case 'interrupted': {
      if (!interrupted) return null;
      return (
        <Screen
          title={c.interruptedTitle}
          corner={letGo}
          foot={
            connected ? (
              <>
                <Button label={c.putBack} disabled={work !== undefined} onPress={() => void recover()} />
                <Button quiet label={c.leave} disabled={work !== undefined} onPress={() => void leave()} />
              </>
            ) : (
              <Button
                label={work === 'search' ? c.searching : c.search}
                disabled={work !== undefined}
                onPress={() => void search()}
              />
            )
          }
        >
          <Text>
            {c.interruptedText(targetText(interrupted.target, t), moment(interrupted.startedAt, t))}
          </Text>
          {!connected && <Passage>{c.interruptedFirst}</Passage>}
          {found?.length === 0 && work === undefined && error === undefined && (
            <Passage warn>{c.none}</Passage>
          )}
          {work === 'recover' && <WorkingLine text={c.working.write} />}
          {failure}
        </Screen>
      );
    }

    case 'trial':
      return (
        <Screen
          title={c.trialTitle}
          corner={work === undefined && letGo}
          foot={
            work === undefined && (
              <Button
                label={error === undefined ? c.trialStart : c.trialAgain}
                onPress={() => void tryOut()}
              />
            )
          }
        >
          <Text>{c.trialText}</Text>
          {work === 'trial' ? <TransferSteps step={step} /> : <Passage>{c.trialNet}</Passage>}
          {failure}
        </Screen>
      );

    case 'switchOff':
      return (
        <Screen
          title={c.offTitle}
          foot={powerCycle && <Button quiet label={c.simulatedCycle} onPress={powerCycle} />}
        >
          <Text>{c.offText}</Text>
          <WorkingLine text={c.offWaiting} />
        </Screen>
      );

    case 'compare':
      return (
        <Screen
          title={c.compareTitle}
          corner={work === undefined && letGo}
          foot={
            work === undefined && (
              <>
                <Button label={c.compare} onPress={() => void compare()} />
                {error !== undefined && <Button quiet label={c.trialAgain} onPress={() => void tryOut()} />}
              </>
            )
          }
        >
          <Text>{c.compareText}</Text>
          {work !== undefined && <WorkingLine text={c.working.compare} />}
          {failure}
        </Screen>
      );

    case 'ready': {
      const recipe = recipeOf(carrying);
      return (
        <Screen
          title={recipe ? c.chosen(recipe.name) : c.slots}
          corner={
            recipe ? (
              <IconButton
                icon="close"
                label={t.common.cancel}
                onPress={() => {
                  carry(undefined);
                }}
              />
            ) : (
              work === undefined && letGo
            )
          }
          foot={
            error !== undefined &&
            work === undefined && <Button label={t.common.again} onPress={forgetError} />
          }
        >
          {overview?.stage === 'confirmed' &&
            ['FS1', 'FS2', 'FS3'].map((label) => {
              const slot = slots?.find((entry) => entry.slot === label);
              return (
                <Row
                  key={label}
                  label={label}
                  value={slot ? slotText(slot, t) : '…'}
                  leads
                  disabled={work !== undefined || slot === undefined}
                  onPress={() => {
                    router.push(
                      recipe ? `/transfer?slot=${label}&recipe=${recipe.id}` : `/choose?slot=${label}`,
                    );
                  }}
                />
              );
            })}
          {failure}
          <Passage>{c.slotsNote}</Passage>
          <View style={styles.apart}>{stored}</View>
          {connected && (
            <Passage>{c.connectedTo(connected.model, connected.firmware.replace(/^0/, ''))}</Passage>
          )}
        </Screen>
      );
    }
  }
}

function slotText(
  slot: { recipeOn: boolean; name?: string; settings: { filmSimulation: keyof Strings['values']['films'] } },
  t: Strings,
): string {
  return slot.recipeOn && slot.name ? slot.name : t.values.films[slot.settings.filmSimulation];
}

function Text({ children }: { children: ReactNode }) {
  return <Txt style={styles.text}>{children}</Txt>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  corner: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  text: { paddingHorizontal: MARGIN, paddingBottom: 14 },
  steps: { paddingHorizontal: MARGIN, paddingTop: 16, paddingBottom: 12, gap: 20 },
  step: { flexDirection: 'row', gap: 16 },
  number: { width: 16 },
  grow: { flex: 1 },
  apart: { marginTop: 18 },
});
