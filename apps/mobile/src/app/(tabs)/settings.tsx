import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Linking, StyleSheet, Switch, View } from 'react-native';
import { CAN_SIMULATE } from '../../camera/backend';
import { ACCENT_IDS } from '../../core/stores';
import { takeCamera } from '../../state/camera';
import { copyLog } from '../../state/log';
import { prefer, tell, useApp, useStrings } from '../../state/library';
import { news } from '../../state/news';
import { Press } from '../../ui/Press';
import { Passage, Row } from '../../ui/Row';
import { Screen } from '../../ui/Screen';
import { ACCENTS, COLOR, MARGIN, TARGET, useAccent } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

const SOURCE = 'https://github.com/teiermobi/furez';

export default function Settings() {
  const t = useStrings();
  const accent = useAccent();
  const { accent: chosen, simulated } = useApp((state) => state.preferences);
  const simulate = async (on: boolean): Promise<void> => {
    // What is known of the simulated camera does not hold for the real one.
    await prefer({ simulated: on, onCamera: {}, sent: {}, paired: false });
    await takeCamera(on);
    await news.forgetCamera();
    await news.look().catch(() => undefined);
  };
  return (
    <Screen title={t.settings.title}>
      <Row label={t.settings.accent} value={t.settings.accents[chosen]} />
      <View style={styles.accents} accessibilityRole="radiogroup" accessibilityLabel={t.settings.accent}>
        {ACCENT_IDS.map((id) => {
          const here = id === chosen;
          return (
            <Press
              key={id}
              accessibilityLabel={t.settings.accents[id]}
              accessibilityState={{ selected: here }}
              onPress={() => void prefer({ accent: id })}
              style={styles.accent}
            >
              <View style={[styles.ring, here && { borderColor: ACCENTS[id] }]}>
                <View style={[styles.dot, { backgroundColor: ACCENTS[id] }]} />
              </View>
            </Press>
          );
        })}
      </View>
      <Row
        label={t.settings.language}
        value={t.settings.languageName}
        leads
        hint={t.settings.languageHint}
        onPress={() => void Linking.openSettings()}
      />
      <Row
        label={t.settings.thanks}
        leads
        onPress={() => {
          router.push('/thanks');
        }}
      />
      <Row label={t.settings.source} value="GitHub" leads onPress={() => void Linking.openURL(SOURCE)} />
      <Row label={t.settings.version} value={Constants.expoConfig?.version ?? ''} />
      <Row
        label={t.settings.copyLog}
        hint={t.settings.logHint}
        onPress={() => {
          copyLog();
          tell(t.settings.copied);
        }}
      />
      {CAN_SIMULATE && (
        <View style={styles.simulated}>
          <View style={styles.grow}>
            <Txt kind="row" color={COLOR.plain}>
              {t.settings.simulated}
            </Txt>
            <Txt kind="small">{t.settings.simulatedHint}</Txt>
          </View>
          <Switch
            value={simulated}
            onValueChange={(on) => void simulate(on)}
            accessibilityLabel={t.settings.simulated}
            trackColor={{ true: accent, false: COLOR.line }}
            thumbColor={COLOR.chalk}
          />
        </View>
      )}
      <View style={styles.words}>
        <Passage>{t.settings.privacy}</Passage>
        <Passage>{t.settings.notFuji}</Passage>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  accents: { flexDirection: 'row', marginLeft: MARGIN - 7, marginBottom: 14, columnGap: 8 },
  accent: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  ring: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1.5,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 22, height: 22, borderRadius: 11 },
  simulated: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: MARGIN,
    paddingVertical: 10,
  },
  grow: { flex: 1 },
  words: { marginTop: 18 },
});
