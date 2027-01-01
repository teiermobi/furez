import type { BluetoothPlan } from '@frs/application';
import type { Recipe } from '@frs/domain';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { changeRows } from '../core/describe';
import { cameraErrorText } from '../core/errors';
import { LookPhoto } from '../look/LookPhoto';
import { useLooks } from '../look/looks';
import type { Size } from '../look/photos';
import { forgetError, prepare, transfer, useCamera } from '../state/camera';
import { recipeOf, useStrings } from '../state/library';
import { Head, useEdges } from '../ui/Head';
import { Button } from '../ui/Press';
import { Group, Passage, Row } from '../ui/Row';
import { goBack, Screen } from '../ui/Screen';
import { TransferSteps, WorkingLine } from '../ui/Steps';
import { CARD_MARGIN } from '../ui/layout';
import { COLOR, CORNER, MARGIN, useAccent } from '../ui/theme';
import { Txt } from '../ui/Txt';

const AWAKE = 'transfer';

/** What a recipe changes on a slot, the yes to it, the transfer, and what the camera shows then. */
export default function TransferPage() {
  const { slot, recipe: id } = useLocalSearchParams<{ slot: string; recipe: string }>();
  // The recipe as it was when the page opened: the plan was made from it.
  const [recipe] = useState(() => recipeOf(id));
  return recipe ? <Transfer slot={slot} recipe={recipe} /> : <Redirect href="/camera" />;
}

function Transfer({ slot, recipe }: { slot: string; recipe: Recipe }) {
  const t = useStrings();
  const { work, step, error } = useCamera();
  const [plan, setPlan] = useState<BluetoothPlan>();
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState(false);
  const running = work === 'transfer';

  const look = useCallback(async (): Promise<void> => {
    setPlan(undefined);
    setProblem(undefined);
    forgetError();
    const prepared = await prepare(slot, recipe);
    if (prepared.ok) setPlan(prepared.value);
    else setProblem(cameraErrorText(prepared.error, t));
  }, [slot, recipe, t]);
  useEffect(() => void look(), [look]);
  useEffect(() => {
    void activateKeepAwakeAsync(AWAKE);
    return () => {
      void deactivateKeepAwake(AWAKE);
    };
  }, []);

  if (done) return <Done slot={slot} recipe={recipe} />;

  const failure = running ? undefined : (error ?? problem);
  const nothingToDo = plan?.changes.length === 0 && !plan.nameChanges && !plan.turnsOn && !plan.empty;
  const start = async (): Promise<void> => {
    if (plan && (await transfer(plan, recipe))) setDone(true);
  };
  const foot = running ? undefined : failure !== undefined ? (
    <>
      <Button label={t.common.again} onPress={() => void look()} />
      <Button kind="quiet" label={t.common.back} onPress={goBack} />
    </>
  ) : nothingToDo ? (
    <Button label={t.common.done} onPress={goBack} />
  ) : (
    <Button label={t.transfer.start} disabled={!plan || work !== undefined} onPress={() => void start()} />
  );

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !running }} />
      <Screen back={!running} full title={t.transfer.title(slot)} foot={foot}>
        <Txt kind="row" style={styles.name}>
          {recipe.name}
        </Txt>
        {running ? (
          <TransferSteps step={step} />
        ) : failure !== undefined ? (
          <Passage warn>{failure}</Passage>
        ) : plan ? (
          <Plan plan={plan} nothingToDo={nothingToDo} />
        ) : (
          <WorkingLine text={t.camera.working.compare} />
        )}
      </Screen>
    </>
  );
}

function Plan({ plan, nothingToDo }: { plan: BluetoothPlan; nothingToDo: boolean }) {
  const t = useStrings();
  const rows = changeRows(plan.changes, t);
  const kept = [...new Set([...plan.kept, ...plan.unsupported].map((path) => t.values.settings[path]))];
  return (
    <Animated.View entering={FadeIn}>
      {nothingToDo && <Passage>{t.transfer.same}</Passage>}
      {plan.turnsOn && <Passage>{t.transfer.turnsOn(plan.label)}</Passage>}
      {plan.empty && <Passage>{t.transfer.empty(plan.label)}</Passage>}
      {rows.length > 0 && !plan.empty && <Passage>{t.transfer.changes}</Passage>}
      {rows.length > 0 && (
        <Group>
          {rows.map(({ path, label, before, after }) => (
            <Row key={path} label={label} value={plan.empty ? after : `${before} → ${after}`} />
          ))}
        </Group>
      )}
      {!nothingToDo && rows.length === 0 && !plan.turnsOn && !plan.empty && (
        <Passage>{t.transfer.onlyName}</Passage>
      )}
      {plan.nameChanges && <Passage>{t.transfer.named(plan.cameraName)}</Passage>}
      {kept.length > 0 && !nothingToDo && <Passage>{t.transfer.kept(kept.join(', '))}</Passage>}
    </Animated.View>
  );
}

/** The end looks like the camera's own display: the recipe in the bar over the picture. */
function Done({ slot, recipe }: { slot: string; recipe: Recipe }) {
  const t = useStrings();
  const accent = useAccent();
  const { foot } = useEdges(true);
  const looks = useLooks(recipe.settings);
  const [size, setSize] = useState<Size>();
  return (
    <Animated.View entering={FadeIn.duration(600)} style={styles.done}>
      <Head
        middle={
          <Txt kind="row" color={COLOR.chalk} numberOfLines={1} style={styles.live}>
            <Txt kind="row" color={accent}>
              {slot}
            </Txt>
            {`  ${recipe.name}`}
          </Txt>
        }
      />
      <View
        style={styles.picture}
        onLayout={({ nativeEvent: { layout } }) => {
          setSize({ width: Math.round(layout.width), height: Math.round(layout.height) });
        }}
      >
        {size && <LookPhoto looks={looks} size={size} />}
      </View>
      <View style={[styles.foot, { paddingBottom: foot }]}>
        <Txt kind="title" accessibilityLiveRegion="polite">
          {t.transfer.doneOn(slot)}
        </Txt>
        <Txt style={styles.after}>
          {slot.startsWith('FS') ? t.transfer.doneText(slot) : t.transfer.doneMenu(slot)}
        </Txt>
        <Button
          label={t.common.done}
          onPress={() => {
            router.dismissTo('/camera');
          }}
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  name: { paddingHorizontal: MARGIN, paddingBottom: 14 },
  done: { flex: 1, backgroundColor: COLOR.black },
  picture: {
    flex: 1,
    marginHorizontal: CARD_MARGIN,
    marginTop: 8,
    overflow: 'hidden',
    borderRadius: CORNER.photo,
    borderCurve: 'continuous',
  },
  live: { maxWidth: '100%', paddingHorizontal: MARGIN },
  foot: { paddingHorizontal: MARGIN, paddingTop: 24 },
  after: { marginTop: 6, marginBottom: 26 },
});
