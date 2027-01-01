import type { BluetoothCustomSlot } from '@frs/application';
import type { FsSlot } from '@frs/domain';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { moment } from '../../core/describe';
import { cameraPage, type CameraPage, type Work } from '../../core/flow';
import { targetText } from '../../core/reasons';
import type { Strings } from '../../i18n/strings';
import {
  carry,
  compare,
  connect,
  disconnect,
  forgetError,
  leave,
  readSlots,
  recover,
  search,
  tryOut,
  useCamera,
} from '../../state/camera';
import { recipeOf, useApp, useStrings } from '../../state/library';
import { useNews } from '../../state/news';
import { closePhotos, usePhotos } from '../../state/photos';
import { CameraDrawing, type CameraPart } from '../../ui/CameraDrawing';
import { HeadWord } from '../../ui/Head';
import { Icon } from '../../ui/Icon';
import { Button, Press } from '../../ui/Press';
import { Passage, Row } from '../../ui/Row';
import { Screen } from '../../ui/Screen';
import { TransferSteps, WorkingLine } from '../../ui/Steps';
import { COLOR, FADE_MS, MARGIN, useAccent, LARGEST_DIAL_TEXT } from '../../ui/theme';
import { Txt } from '../../ui/Txt';
import { useWatch } from '../../ui/useWatch';

const AWAKE = 'camera';
const PLACES = ['FS1', 'FS2', 'FS3', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'];
/** What is lit on the pages of the guide. */
const PARTS: readonly CameraPart[] = ['switch', 'bluetooth', 'menu'];
/** Where the camera shows its code. The real one is only on the camera and in the message of the phone. */
const DIGITS = ['•  •  •  •  •  •'];

/**
 * The way to the camera, one page after the other: connect, trial, off and on, compare, and then its three slots. The
 * order is that of BluetoothService, which refuses everything out of turn.
 */
export default function CameraPlace() {
  const state = useCamera();
  const { work, available, overview, interrupted, trialReturned, error } = state;
  const paired = useApp((app) => app.preferences.paired);
  const page = cameraPage({
    available,
    overview,
    interrupted: interrupted !== undefined,
    work,
    trialReturned,
    paired,
    photos: usePhotos((state) => state.stage !== 'closed'),
  });
  const { slots } = state;

  useWatch();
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
  const paired = useApp((state) => state.preferences.paired);
  const c = t.camera;
  const connected = overview?.state.camera ?? undefined;
  const version = useNews((state) => state.version);
  const news = version !== null && (
    <Row
      label={t.update.newsTitle(version)}
      open
      leads
      disabled={work !== undefined}
      onPress={() => {
        router.push('/update');
      }}
    />
  );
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
  const letGo = connected && <HeadWord text={c.disconnect} onPress={() => void disconnect()} />;

  const missed = found?.length === 0 && work === undefined && error === undefined && (
    <Passage warn>{paired ? c.none : c.noneNew}</Passage>
  );
  const seen = found?.map((camera) => (
    <Row key={camera.id} label={c.connectTo(camera.model)} leads onPress={() => void connect(camera.id)} />
  ));

  switch (page) {
    case 'unavailable':
      return (
        <Screen title={c.unavailableTitle} picture={<CameraDrawing part="film" />}>
          <Text>{c.unavailableText}</Text>
        </Screen>
      );

    case 'photos':
      return (
        <Screen
          title={t.photos.openTitle}
          picture={<CameraDrawing part="film" />}
          left={<HeadWord text={c.disconnect} onPress={() => void closePhotos()} />}
          foot={
            <Button
              label={t.photos.toPhotos}
              onPress={() => {
                router.navigate('/photos');
              }}
            />
          }
        >
          <Text>{t.photos.openText}</Text>
        </Screen>
      );

    case 'start':
      return (
        <Guide
          seen={seen}
          notes={failure || missed || undefined}
          stored={
            <>
              {news}
              {stored}
            </>
          }
        />
      );

    case 'switchOn':
      return (
        <Screen
          title={c.onAgainTitle}
          picture={<CameraDrawing part="switch" waiting={work === undefined} />}
          foot={
            <Button
              label={busyText(work, t) ?? c.onAgain}
              disabled={work !== undefined}
              onPress={() => void search()}
            />
          }
        >
          <Text>{`${c.onHint} ${c.onText}`}</Text>
          {failure}
          {missed}
          {seen}
        </Screen>
      );

    case 'pairing':
      return (
        <Screen title={c.pairingTitle} picture={<CameraDrawing part="menu" waiting screen={DIGITS} />}>
          <Text>{c.pairingText}</Text>
          <WorkingLine text={c.working.connect} />
        </Screen>
      );

    case 'interrupted': {
      if (!interrupted) return null;
      return (
        <Screen
          title={c.interruptedTitle}
          left={letGo}
          foot={
            connected ? (
              <>
                <Button label={c.putBack} disabled={work !== undefined} onPress={() => void recover()} />
                <Button
                  kind="quiet"
                  label={c.leave}
                  disabled={work !== undefined}
                  onPress={() => void leave()}
                />
              </>
            ) : (
              <Button
                label={busyText(work, t) ?? c.search}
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
          {missed}
          {work === 'recover' && <WorkingLine text={c.working.write} />}
          {failure}
        </Screen>
      );
    }

    case 'trial':
      return (
        <Screen
          title={c.trialTitle}
          picture={work === undefined && <CameraDrawing part="film" />}
          left={work === undefined && letGo}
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
          picture={<CameraDrawing part="switch" waiting />}
          foot={powerCycle && <Button kind="quiet" label={c.simulatedCycle} onPress={powerCycle} />}
        >
          <Text>{c.offText}</Text>
          <WorkingLine text={c.offWaiting} />
        </Screen>
      );

    case 'compare':
      return (
        <Screen
          title={c.compareTitle}
          picture={<CameraDrawing part="film" />}
          left={work === undefined && letGo}
          foot={
            work === undefined && (
              <>
                <Button label={c.compare} onPress={() => void compare()} />
                {error !== undefined && (
                  <Button kind="quiet" label={c.trialAgain} onPress={() => void tryOut()} />
                )}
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
          left={
            recipe ? (
              <HeadWord
                text={t.common.cancel}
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
            PLACES.map((label) => {
              const slot =
                slots?.fs.find((entry) => entry.slot === label) ??
                slots?.custom.find((entry) => entry.label === label);
              return (
                <SlotRow
                  key={label}
                  slot={label}
                  {...(slot ? slotText(slot, t) : { name: '…' })}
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
          <View style={styles.apart}>
            {stored}
            {news || (
              <Row
                label={t.update.title}
                leads
                disabled={work !== undefined}
                onPress={() => {
                  router.push('/update');
                }}
              />
            )}
          </View>
          {connected && (
            <Passage>{c.connectedTo(connected.model, connected.firmware.replace(/^0/, ''))}</Passage>
          )}
        </Screen>
      );
    }
  }
}

/** What the button that looks for the camera is doing. */
function busyText(work: Work | undefined, t: Strings): string | undefined {
  if (work === 'search') return t.camera.searching;
  return work === undefined ? undefined : t.camera.working.connect;
}

/** The way to the first connection, one thing at a time. Whoever has been through it starts at the search. */
function Guide({ seen, notes, stored }: { seen: ReactNode; notes: ReactNode; stored: ReactNode }) {
  const t = useStrings();
  const c = t.camera;
  const work = useCamera((state) => state.work);
  const paired = useApp((state) => state.preferences.paired);
  /** 0 is the page before the first step. */
  const [step, setStep] = useState(0);
  const find = (
    <Button
      label={busyText(work, t) ?? c.search}
      disabled={work !== undefined}
      onPress={() => void search()}
    />
  );
  const now = c.steps[step - 1];
  const last = step === c.steps.length;
  return (
    <Animated.View key={step} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
      {now ? (
        <Screen
          back
          full={false}
          onBack={() => {
            setStep(step - 1);
          }}
          title={now.title}
          above={t.home.of(step, c.steps.length)}
          picture={
            <CameraDrawing part={PARTS[step - 1] ?? 'menu'} waiting screen={last ? c.menu : undefined} />
          }
          foot={
            last ? (
              find
            ) : (
              <Button
                label={c.next}
                onPress={() => {
                  setStep(step + 1);
                }}
              />
            )
          }
        >
          <Text>{now.text}</Text>
          {notes}
          {seen}
        </Screen>
      ) : (
        <Screen
          title={paired ? c.onTitle : c.connectTitle}
          picture={<CameraDrawing part={paired ? 'switch' : 'film'} />}
          foot={
            <>
              {paired ? (
                find
              ) : (
                <Button
                  label={c.begin}
                  onPress={() => {
                    setStep(1);
                  }}
                />
              )}
              <Button
                kind="quiet"
                label={paired ? c.pairAgain : (busyText(work, t) ?? c.paired)}
                disabled={work !== undefined}
                onPress={() => {
                  if (paired) setStep(1);
                  else void search();
                }}
              />
            </>
          }
        >
          <Text>{paired ? c.onHint : c.connectText}</Text>
          {notes ?? <Passage>{c.onlyFor}</Passage>}
          {seen}
          {stored}
        </Screen>
      )}
    </Animated.View>
  );
}

/** A place of the film dial, as large as the camera shows it. */
function SlotRow({
  slot,
  name,
  film,
  disabled,
  onPress,
}: {
  slot: string;
  name: string;
  film?: string | undefined;
  disabled: boolean;
  onPress: () => void;
}) {
  const accent = useAccent();
  return (
    <Press
      accessibilityLabel={[slot, name, film].filter(Boolean).join(', ')}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.slot}
    >
      <Txt
        kind="title"
        color={accent}
        numberOfLines={1}
        maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
        style={styles.slotName}
      >
        {slot}
      </Txt>
      <View style={styles.grow}>
        <Txt
          kind="title"
          numberOfLines={2}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
          accessibilityRole="none"
        >
          {name}
        </Txt>
        {film !== undefined && <Txt kind="small">{film}</Txt>}
      </View>
      <Icon name="next" size={18} color={COLOR.faint} />
    </Press>
  );
}

/** A recipe says its name and its film; a place that only sets the film says so, and so does one never used. */
function slotText(slot: FsSlot | BluetoothCustomSlot, t: Strings): { name: string; film?: string } {
  const film = t.values.films[slot.settings.filmSimulation];
  if ('empty' in slot) return slot.empty ? { name: t.camera.slotUnused } : { name: slot.name || film, film };
  return slot.recipeOn && slot.name ? { name: slot.name, film } : { name: film, film: t.camera.slotEmpty };
}

function Text({ children }: { children: ReactNode }) {
  return <Txt style={styles.text}>{children}</Txt>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  text: { paddingHorizontal: MARGIN, paddingBottom: 14 },
  slot: {
    minHeight: 88,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: MARGIN,
    paddingVertical: 10,
  },
  slotName: { minWidth: 76, paddingRight: 14 },
  grow: { flex: 1 },
  apart: { marginTop: 18 },
});
