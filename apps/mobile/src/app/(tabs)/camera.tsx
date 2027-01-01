import type { BluetoothCustomSlot } from '@frs/application';
import type { FsSlot } from '@frs/domain';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { moment } from '../../core/describe';
import { cameraErrorText } from '../../core/errors';
import { cameraErrand, cameraPage, type CameraPage, type Work } from '../../core/flow';
import { cameraSign, type CameraSign } from '../../core/link';
import { targetText } from '../../core/reasons';
import type { Strings } from '../../i18n/strings';
import { useArrivals } from '../../state/arrivals';
import {
  bluetoothPermission,
  carry,
  compare,
  connect,
  disconnect,
  forgetError,
  giveUpErrand,
  goOnErrand,
  guide,
  leave,
  recover,
  search,
  seek,
  tryOut,
  useCamera,
} from '../../state/camera';
import { recipeOf, useApp, useStrings } from '../../state/library';
import { useLink, wantBack } from '../../state/link';
import { useNews } from '../../state/news';
import { stopFetching, usePhotos } from '../../state/photos';
import { usePlace } from '../../state/place';
import { CameraDrawing, type CameraPart } from '../../ui/CameraDrawing';
import { HeadWord } from '../../ui/Head';
import { Icon } from '../../ui/Icon';
import { Button, Press } from '../../ui/Press';
import { Group, INSIDE, Passage, Row } from '../../ui/Row';
import { Screen } from '../../ui/Screen';
import { TransferSteps, WorkingLine } from '../../ui/Steps';
import { COLOR, FADE_MS, MARGIN, useAccent, LARGEST_DIAL_TEXT } from '../../ui/theme';
import { Txt } from '../../ui/Txt';
import { TapShutter } from '../../ui/Waiting';

const AWAKE = 'camera';
/** The film dial, and the places of the mode dial. */
const PLACES = [
  ['FS1', 'FS2', 'FS3'],
  ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'],
] as const;
/** What is lit on the pages of the guide. */
const PARTS: readonly CameraPart[] = ['bluetooth', 'menu'];
/** Where the camera shows its code. The real one is only on the camera and in the message of the phone. */
const DIGITS = ['•  •  •  •  •  •'];

/**
 * The way to the camera, one page after the other: connect, trial, off and on, compare, and then its three slots. The
 * order is that of BluetoothService, which refuses everything out of turn. A camera the phone knows connects by itself
 * (state/link.ts), and whoever comes here sees what is on it without asking for it.
 */
export default function CameraPlace() {
  const state = useCamera();
  const { work, available, overview, interrupted, trialReturned, trialPassed, error, slots, onwards } = state;
  const paired = useApp((app) => app.preferences.paired);
  const page = cameraPage({
    available,
    overview,
    interrupted: interrupted !== undefined,
    work,
    trialReturned,
    trialPassed,
    // Somebody who pairs anew goes the whole way.
    paired: paired && state.guide === 0,
    // They close as soon as somebody comes here. Only what is on its way to the phone is waited for.
    photos: usePhotos((state) => state.fetching !== undefined),
  });
  const isHere = usePlace(({ place }) => place === 'camera');
  const next = cameraErrand({
    overview,
    interrupted: interrupted !== undefined,
    work,
    failed: error !== undefined,
    read: slots !== undefined,
  });
  // One after the other.
  const errand = state.byItself ? undefined : next;

  // Where new photos come by themselves, the camera connects also when nobody looks.
  const front = useLink((link) => link.front);
  useEffect(() => {
    if (isHere && front && errand) void goOnErrand(errand);
  }, [isHere, front, errand]);
  // The camera has a menu open. It is asked again and again, but nobody has to wait for that here.
  const waits = state.waiting && state.byItself;
  useEffect(() => {
    if (!isHere && waits) void giveUpErrand();
  }, [isHere, waits]);
  const connected = overview?.state.camera != null;
  useEffect(() => {
    if (!isHere) {
      // Whoever goes somewhere else in the middle of it has their camera back as it was.
      if (paired && useCamera.getState().guide > 0) guide(0);
    } else if (onwards === 'photos' && connected && paired && work === undefined) {
      guide(0);
      router.navigate('/photos');
    }
  }, [isHere, onwards, connected, paired, work]);
  useEffect(() => {
    if (work === undefined) return;
    void activateKeepAwakeAsync(AWAKE);
    return () => {
      void deactivateKeepAwake(AWAKE);
    };
  }, [work]);

  return (
    <Animated.View key={waits ? 'waits' : page} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
      {waits ? <TapShutter /> : <Page page={page} />}
    </Animated.View>
  );
}

function Page({ page }: { page: CameraPage }) {
  const t = useStrings();
  const { work, step, error, found, slots, overview, interrupted, carrying, backups, powerCycle } =
    useCamera();
  const guiding = useCamera((state) => state.guide > 0);
  const paired = useApp((state) => state.preferences.paired);
  const c = t.camera;
  const connected = overview?.state.camera ?? undefined;
  const version = useNews((state) => state.version);
  /** The simulated camera has no shutter of its own. */
  const shoot = useArrivals(({ wanted, shoot }) => (wanted ? shoot : undefined));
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
          left={<HeadWord text={t.common.cancel} onPress={stopFetching} />}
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

    case 'start': {
      const more = (
        <>
          {news}
          {stored}
        </>
      );
      if (guiding) return <Guide seen={seen} notes={failure || missed || undefined} />;
      if (paired) return <Absent more={more} />;
      return (
        <Screen
          title={c.connectTitle}
          picture={<CameraDrawing part="film" />}
          foot={
            <>
              <Button
                label={c.begin}
                onPress={() => {
                  guide(1);
                }}
              />
              <Button
                kind="quiet"
                label={busyText(work, t) ?? c.paired}
                disabled={work !== undefined}
                onPress={() => void search()}
              />
            </>
          }
        >
          <Text>{c.connectText}</Text>
          {failure || missed || <Passage>{c.onlyFor}</Passage>}
          {seen}
          {more}
        </Screen>
      );
    }

    case 'switchOn':
      return <Absent again />;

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
                label={busyText(work, t) ?? c.connect}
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
            work === undefined &&
            error !== undefined && (
              <>
                <Button label={c.compare} onPress={() => void compare()} />
                <Button kind="quiet" label={c.trialAgain} onPress={() => void tryOut()} />
              </>
            )
          }
        >
          <Text>{c.compareText}</Text>
          {error === undefined && <WorkingLine text={c.working.compare} />}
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
            error !== undefined && work === undefined ? (
              <Button label={t.common.again} onPress={forgetError} />
            ) : (
              shoot && !recipe && <Button kind="quiet" label={t.arrivals.shoot} onPress={shoot} />
            )
          }
        >
          {overview?.stage === 'confirmed' &&
            PLACES.map((labels) => (
              <Group key={labels[0]}>
                {labels.map((label) => {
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
              </Group>
            ))}
          {failure}
          <Passage>{c.slotsNote}</Passage>
          <Group>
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
          </Group>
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

/**
 * The camera this phone knows is not connected yet. It connects by itself, so the page says what it waits for; a button
 * is only there for what nothing but a tap can do. `again`: the trial has sent somebody to switch it off and on.
 */
function Absent({ again = false, more }: { again?: boolean; more?: ReactNode }) {
  const t = useStrings();
  const c = t.camera;
  const { overview, error, switchOn } = useCamera();
  const { phase, problem, letGo } = useLink();
  const connected = overview?.state.camera != null;
  const said = cameraSign({ paired: true, phase, connected, photos: false, letGo }) ?? 'calling';
  // Somebody has just switched it off themselves: they need not wait until that is found out.
  const sign: CameraSign = again && said === 'calling' ? 'silent' : said;
  // Nobody has paired anything just now.
  const reason = problem ? cameraErrorText(problem, t) : t.errors.PAIRING_FAILED;
  const unasked = sign === 'notAllowed' && bluetoothPermission() === 'unasked';
  const pairAgain = (kind: 'main' | 'quiet') => (
    <Button
      kind={kind}
      label={c.pairAgain}
      onPress={() => {
        guide(1);
      }}
    />
  );
  const page = (title: string, part: CameraPart, text: ReactNode, foot?: ReactNode) => (
    <Screen title={title} picture={<CameraDrawing part={part} waiting={sign === 'silent'} />} foot={foot}>
      {text}
      {more}
    </Screen>
  );
  const show = (): ReactNode => {
    if (error !== undefined)
      return page(
        c.failed,
        'film',
        <Passage warn>{error}</Passage>,
        <>
          <Button
            label={t.common.again}
            onPress={() => {
              forgetError();
              wantBack();
            }}
          />
          {pairAgain('quiet')}
        </>,
      );
    switch (sign) {
      case 'here':
      case 'calling':
        return page(c.connecting, 'film', <WorkingLine text={c.working.connect} />);
      case 'silent':
        return page(
          again ? c.onAgainTitle : c.onTitle,
          'switch',
          <Text>{`${again ? c.onText : c.onItsOwn} ${c.onHint}`}</Text>,
          <>
            {switchOn && <Button kind="quiet" label={c.simulatedOn} onPress={switchOn} />}
            {pairAgain('quiet')}
          </>,
        );
      case 'bluetoothOff':
        return page(c.offTheAir, 'film', <Text>{c.offTheAirText}</Text>);
      case 'notAllowed':
        return page(
          unasked ? c.unasked : c.notAllowed,
          'film',
          <Text>{unasked ? c.unaskedText : c.notAllowedText}</Text>,
          unasked ? (
            <Button label={c.connect} onPress={() => void search()} />
          ) : (
            <Button label={t.photos.settings} onPress={() => void Linking.openSettings()} />
          ),
        );
      case 'refused':
        return page(
          c.refused,
          'bluetooth',
          <Text>{reason === t.errors.PAIRING_FAILED ? c.forgotten : reason}</Text>,
          <>
            {pairAgain('main')}
            {problem && <Button kind="quiet" label={t.common.again} onPress={wantBack} />}
          </>,
        );
      case 'letGo':
        return page(
          c.away,
          'film',
          <Text>{c.awayText}</Text>,
          <Button label={c.connect} onPress={wantBack} />,
        );
    }
  };
  return (
    <Animated.View key={sign} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
      {show()}
    </Animated.View>
  );
}

/** The way to the first connection, or to a new one: two things at the camera. The search begins with the second. */
function Guide({ seen, notes }: { seen: ReactNode; notes: ReactNode }) {
  const t = useStrings();
  const c = t.camera;
  const { guide: step, error, found } = useCamera();
  const last = step === c.steps.length;
  const now = c.steps[step - 1];
  const [seeking, setSeeking] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!last) return;
    const { error, found } = useCamera.getState();
    // Something has come of the search before: somebody has to read it first.
    if (round === 0 && (error !== undefined || found !== undefined)) return;
    let isThere = true;
    setSeeking(true);
    void seek(() => isThere).finally(() => {
      if (isThere) setSeeking(false);
    });
    return () => {
      isThere = false;
      setSeeking(false);
    };
  }, [last, round]);
  if (!now) return null;
  const over = !seeking && (error !== undefined || found !== undefined);
  return (
    <Animated.View key={step} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
      <Screen
        back
        full={false}
        onBack={() => {
          guide(step - 1);
        }}
        title={now.title}
        above={t.home.of(step, c.steps.length)}
        picture={
          <CameraDrawing part={PARTS[step - 1] ?? 'menu'} waiting screen={last ? c.menu : undefined} />
        }
        foot={
          last ? (
            over && (
              <Button
                label={t.common.again}
                onPress={() => {
                  setRound(round + 1);
                }}
              />
            )
          ) : (
            <Button
              label={c.next}
              onPress={() => {
                guide(step + 1);
              }}
            />
          )
        }
      >
        <Text>{now.text}</Text>
        {last && !over && <WorkingLine text={c.searching} />}
        {!last && bluetoothPermission() === 'unasked' && <Passage>{c.unaskedText}</Passage>}
        {!seeking && notes}
        {seen}
      </Screen>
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
        style={[styles.large, styles.slotName]}
      >
        {slot}
      </Txt>
      <View style={styles.grow}>
        <Txt
          kind="title"
          numberOfLines={2}
          maxFontSizeMultiplier={LARGEST_DIAL_TEXT}
          accessibilityRole="none"
          style={styles.large}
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
    minHeight: 74,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: INSIDE,
    paddingVertical: 8,
  },
  slotName: { minWidth: 66, paddingRight: 12 },
  large: { fontSize: 24, lineHeight: 31 },
  grow: { flex: 1 },
});
