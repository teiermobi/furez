import { getDocumentAsync } from 'expo-document-picker';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Stack } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { judge, updatePage, type UpdatePage } from '../core/update';
import { askVersion, forgetError, lookAtUpdate, search, stopUpdate, useCamera } from '../state/camera';
import { tell, useApp, useStrings } from '../state/library';
import { occupy, useLink } from '../state/link';
import { news, useNews } from '../state/news';
import {
  bringNewest,
  bringNothing,
  chooseFile,
  lookForRelease,
  putFileAway,
  sendChosen,
  useUpdate,
} from '../state/update';
import { CameraDrawing } from '../ui/CameraDrawing';
import { Changes } from '../ui/Changes';
import { Button } from '../ui/Press';
import { Progress } from '../ui/Progress';
import { Group, Passage, Row } from '../ui/Row';
import { Screen } from '../ui/Screen';
import { WorkingLine } from '../ui/Steps';
import { FADE_MS, MARGIN } from '../ui/theme';
import { Txt } from '../ui/Txt';

const AWAKE = 'update';

/**
 * A new FUREZ for the camera without a card. It is sent over Bluetooth, and then the camera asks on its own screen: only
 * MENU/OK there writes it into its memory. From then on nothing is asked by the clock, because a look makes the camera
 * pack all its settings while it may be writing; the page looks when somebody says so.
 */
export default function Update() {
  const { work, update, overview, share } = useCamera();
  const loading = useUpdate((state) => state.busy === 'loading');
  const bringing = useUpdate((state) => state.bringing);
  const chosen = useUpdate((state) => state.chosen !== undefined);
  const offered = useNews((state) => state.version !== null);
  const connected = overview?.state.camera != null;
  const page = updatePage({
    answer: update,
    connected,
    sending: share !== undefined || loading,
    news: offered && !chosen,
    bringing,
  });
  const running = work === 'update' || loading;
  const ready = bringing && connected && work === undefined && !loading;
  useEffect(() => {
    // The camera was off when somebody wanted it there, and has connected by itself since.
    if (ready) void bringNewest();
  }, [ready]);
  const handed = update?.state === 'offered' || update?.state === 'writing' || update?.state === 'failed';
  // It may be writing. Nothing calls it then until somebody has seen it switched off and on.
  useEffect(() => (handed ? occupy() : undefined), [handed]);
  useEffect(() => {
    forgetError();
    void lookForRelease();
    return () => {
      bringNothing();
      const { fresh, version } = useNews.getState();
      if (fresh && version !== null) void news.see(version);
    };
  }, []);
  useEffect(() => {
    if (!running) return;
    void activateKeepAwakeAsync(AWAKE);
    return () => {
      void deactivateKeepAwake(AWAKE);
    };
  }, [running]);
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: page !== 'sending' }} />
      <Animated.View key={page} entering={FadeIn.duration(FADE_MS)} style={styles.page}>
        <Page page={page} connected={connected} />
      </Animated.View>
    </>
  );
}

function Page({ page, connected }: { page: UpdatePage; connected: boolean }) {
  const t = useStrings();
  const u = t.update;
  const { work, error, found, update, sent, share = 0, powerCycle, switchOn, pressOk } = useCamera();
  const paired = useApp((state) => state.preferences.paired);
  // A camera that is off is waited for, whoever switches it on needs no button here.
  const awaited = useLink(({ phase }) => phase === 'silent') && paired;
  const { chosen, busy, problem, bringing } = useUpdate();
  const { version: offered, installed, changes, newest } = useNews();
  const [stopping, setStopping] = useState(false);
  const working = work !== undefined;
  const runs = update?.version ?? '';
  const failure = error !== undefined && !working && <Passage warn>{error}</Passage>;
  const missed = found?.length === 0 && !working && <Passage warn>{t.camera.none}</Passage>;

  const look = async (): Promise<void> => {
    if (!connected) await search();
    if (useCamera.getState().overview?.state.camera == null) return;
    await lookAtUpdate();
    if (useCamera.getState().update?.state === 'offered') tell(u.notYet);
  };
  const connectOr = (label: string): string =>
    working ? (work === 'search' || work === 'connect' ? t.camera.working.connect : u.asking) : label;
  const lookButton = (label: string) => (
    <Button
      label={connectOr(connected ? label : u.reconnect)}
      disabled={working}
      onPress={() => void look()}
    />
  );

  const pick = async (): Promise<void> => {
    const picked = await getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
    const [asset] = picked.assets ?? [];
    if (asset) await chooseFile(asset.uri);
  };

  switch (page) {
    case 'news':
      return (
        <Screen
          back
          title={u.newsTitle(offered ?? '')}
          foot={
            <>
              <Button
                label={u.bring}
                disabled={working}
                onPress={() => {
                  forgetError();
                  void bringNewest();
                }}
              />
              <Button kind="quiet" label={u.choose} disabled={working} onPress={() => void pick()} />
            </>
          }
        >
          <Text>{[installed === null ? '' : u.runsOn(installed), u.newsText].join(' ').trim()}</Text>
          {problem !== undefined && <Passage warn>{problem}</Passage>}
          {failure}
          <Changes versions={changes} />
        </Screen>
      );

    case 'connect':
      return (
        <Screen
          back
          title={t.camera.onTitle}
          picture={<CameraDrawing part="switch" waiting={awaited} />}
          foot={
            <>
              {awaited && switchOn && <Button kind="quiet" label={t.camera.simulatedOn} onPress={switchOn} />}
              {!awaited && (
                <Button
                  label={connectOr(t.camera.connect)}
                  disabled={working}
                  onPress={() => void (bringing ? bringNewest() : search())}
                />
              )}
            </>
          }
        >
          <Text>{bringing || awaited ? `${t.camera.onHint} ${u.goesOn}` : t.camera.onHint}</Text>
          {failure}
          {missed}
        </Screen>
      );

    case 'ask':
      return (
        <Screen
          back
          title={u.askTitle}
          picture={<CameraDrawing part="film" />}
          foot={working ? undefined : <Button label={u.ask} onPress={() => void askVersion()} />}
        >
          <Text>{u.askText}</Text>
          {working && <WorkingLine text={u.asking} />}
          {failure}
        </Screen>
      );

    case 'ready': {
      const offer = chosen ?? (newest === null ? undefined : { version: newest, file: false });
      const verdict = offer && judge(offer, runs);
      const sendable = offer !== undefined && verdict?.sendable === true;
      return (
        <Screen
          back
          title={sendable ? u.ready(offer.version) : u.current(runs)}
          foot={
            <>
              {sendable && (
                <Button
                  label={u.send(offer.version)}
                  onPress={() => {
                    forgetError();
                    void sendChosen();
                  }}
                />
              )}
              {!offer && busy === undefined && (
                <Button label={t.common.again} onPress={() => void lookForRelease()} />
              )}
              <Button
                kind="quiet"
                label={chosen ? u.putAway : u.choose}
                onPress={() => {
                  if (chosen) putFileAway();
                  else void pick();
                }}
              />
            </>
          }
        >
          {sendable ? (
            <Text>{u.promise}</Text>
          ) : (
            offer && <Text>{verdict?.step === 0 ? u.currentText : u.aheadText(offer.version)}</Text>
          )}
          <Group>
            <Row label={u.onCamera} value={runs} />
            {offer && <Row label={offer.file ? u.inFile : u.newest} value={offer.version} open={sendable} />}
          </Group>
          {!offer && busy === 'looking' && <WorkingLine text={u.looking} />}
          {chosen && verdict && verdict.step <= 0 && (
            <Passage warn>
              {[verdict.step === 0 ? u.sameFile : u.olderFile, verdict.noWayBack ? u.noWayBack : '']
                .join(' ')
                .trim()}
            </Passage>
          )}
          {problem !== undefined && <Passage warn>{problem}</Passage>}
          {failure}
          {sendable && <Passage>{u.duration}</Passage>}
        </Screen>
      );
    }

    case 'sending':
      return (
        <Screen
          title={busy === 'loading' ? u.loading : u.sending(Math.floor(share * 100))}
          full
          picture={<CameraDrawing part="film" />}
          foot={
            busy !== 'loading' && (
              <Button
                kind="line"
                label={stopping ? u.stopping : u.stop}
                disabled={stopping}
                onPress={() => {
                  setStopping(true);
                  bringNothing();
                  stopUpdate();
                }}
              />
            )
          }
        >
          <Text>{u.promise}</Text>
          <Progress share={share} label={u.title} />
          <Passage>{t.camera.keepOn}</Passage>
        </Screen>
      );

    case 'confirm': {
      const version = sent && sent.sum === update?.sum ? sent.version : undefined;
      return (
        <Screen
          back
          title={u.confirmTitle}
          picture={
            <CameraDrawing
              part="menu"
              waiting={!working}
              screen={[u.screenTitle, ...(version ? [u.fromTo(runs, version)] : [])]}
            />
          }
          foot={
            <>
              {lookButton(u.itSays)}
              {connected && (
                <Button kind="quiet" label={u.again} disabled={working} onPress={() => void askVersion()} />
              )}
              {pressOk && <Button kind="quiet" label={u.simulatedOk} onPress={pressOk} />}
            </>
          }
        >
          <Text>{u.confirmText}</Text>
          <Passage>{u.notShown}</Passage>
          {failure}
          {missed}
        </Screen>
      );
    }

    case 'writing':
      return (
        <Screen
          back
          title={u.writing}
          picture={<CameraDrawing part="film" waiting />}
          foot={lookButton(u.itSays)}
        >
          <Text>{u.writingText}</Text>
          {failure}
          {missed}
        </Screen>
      );

    case 'written':
      return (
        <Screen
          back
          title={u.written}
          picture={<CameraDrawing part="switch" waiting={!working} />}
          foot={
            <>
              {lookButton(u.checkVersion)}
              {powerCycle && connected && (
                <Button kind="quiet" label={t.camera.simulatedCycle} onPress={powerCycle} />
              )}
            </>
          }
        >
          <Text>{u.writtenText}</Text>
          {failure}
          {missed}
        </Screen>
      );

    case 'failed':
      return (
        <Screen
          back
          title={u.failed}
          picture={<CameraDrawing part="menu" waiting={!working} />}
          foot={
            <>
              {lookButton(u.itSays)}
              {connected && (
                <Button kind="quiet" label={u.again} disabled={working} onPress={() => void askVersion()} />
              )}
            </>
          }
        >
          <Text>{u.failedText}</Text>
          {failure}
          {missed}
        </Screen>
      );

    case 'later':
      return (
        <Screen
          back
          title={u.later}
          picture={<CameraDrawing part="menu" />}
          foot={
            connected ? (
              <Button label={connectOr(u.again)} disabled={working} onPress={() => void askVersion()} />
            ) : (
              lookButton(u.again)
            )
          }
        >
          <Text>{u.laterText}</Text>
          {failure}
          {missed}
        </Screen>
      );
  }
}

function Text({ children }: { children: ReactNode }) {
  return <Txt style={styles.text}>{children}</Txt>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  text: { paddingHorizontal: MARGIN, paddingBottom: 14 },
});
