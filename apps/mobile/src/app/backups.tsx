import { router } from 'expo-router';
import { moment } from '../core/describe';
import { reasonText } from '../core/reasons';
import { backUp, useCamera } from '../state/camera';
import { tell, useStrings } from '../state/library';
import { Button } from '../ui/Press';
import { Group, Passage, Row } from '../ui/Row';
import { Screen } from '../ui/Screen';
import { TransferSteps } from '../ui/Steps';

export default function Backups() {
  const t = useStrings();
  const { backups, overview, work, step, error, interrupted } = useCamera();
  const connected = overview?.state.camera != null;
  const canRestore = connected && overview.stage === 'confirmed' && interrupted === undefined;
  const backUpNow = async (): Promise<void> => {
    if (await backUp()) tell(t.backups.stored);
  };
  return (
    <Screen
      back
      title={t.backups.title}
      foot={
        connected ? (
          <Button label={t.backups.now} disabled={work !== undefined} onPress={() => void backUpNow()} />
        ) : undefined
      }
    >
      <Passage>{t.backups.intro}</Passage>
      {work === 'backup' && <TransferSteps step={step} />}
      {error !== undefined && work === undefined && <Passage warn>{error}</Passage>}
      {backups.length === 0 && <Passage>{t.backups.empty}</Passage>}
      {backups.length > 0 && (
        <Group>
          {backups.map(({ id, createdAt, reason }) => (
            <Row
              key={id}
              label={moment(createdAt, t)}
              value={reasonText(reason, t)}
              leads={canRestore}
              onPress={
                canRestore
                  ? () => {
                      router.push(`/restore?id=${id}`);
                    }
                  : undefined
              }
            />
          ))}
        </Group>
      )}
      {!canRestore && backups.length > 0 && <Passage>{t.backups.needsCamera}</Passage>}
    </Screen>
  );
}
