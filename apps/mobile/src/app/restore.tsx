import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { moment } from '../core/describe';
import { reasonText } from '../core/reasons';
import { forgetError, restore, useCamera } from '../state/camera';
import { useStrings } from '../state/library';
import { Button } from '../ui/Press';
import { Group, Passage, Row } from '../ui/Row';
import { Screen } from '../ui/Screen';
import { TransferSteps } from '../ui/Steps';
import { MARGIN } from '../ui/theme';
import { Txt } from '../ui/Txt';

const AWAKE = 'restore';

/** Puts a stored state back, after saying that it is all of the settings and not only the recipes. */
export default function Restore() {
  const t = useStrings();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { work, step, error, backups } = useCamera();
  const [backup] = useState(() => backups.find((entry) => entry.id === id));
  const [done, setDone] = useState(false);
  useEffect(() => {
    forgetError();
    void activateKeepAwakeAsync(AWAKE);
    return () => {
      void deactivateKeepAwake(AWAKE);
    };
  }, []);
  if (!backup) return <Redirect href="/camera" />;

  const when = moment(backup.createdAt, t);
  const running = work === 'restore';
  const start = async (): Promise<void> => {
    if (await restore(backup.id)) setDone(true);
  };
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !running }} />
      <Screen
        back={!running && !done}
        full
        title={done ? t.backups.restored : t.backups.restoreTitle}
        foot={
          running ? undefined : done ? (
            <Button
              label={t.common.done}
              onPress={() => {
                router.dismissTo('/camera');
              }}
            />
          ) : (
            <Button
              label={t.backups.restoreStart}
              disabled={work !== undefined}
              onPress={() => void start()}
            />
          )
        }
      >
        <Txt style={{ paddingHorizontal: MARGIN, paddingBottom: 14 }}>
          {done ? t.backups.restoredText(when) : t.backups.restoreText(when)}
        </Txt>
        {!done && !running && (
          <Group>
            <Row label={when} value={reasonText(backup.reason, t)} />
          </Group>
        )}
        {running && <TransferSteps step={step} />}
        {error !== undefined && !running && <Passage warn>{error}</Passage>}
      </Screen>
    </>
  );
}
