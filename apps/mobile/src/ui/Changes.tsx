import type { VersionChanges } from '@frs/domain';
import { StyleSheet, View } from 'react-native';
import { useLanguage } from '../state/collection';
import { COLOR, MARGIN } from './theme';
import { Txt } from './Txt';

/** What is new, in short sentences: one version, or several under their numbers when some were left out. */
export function Changes({ versions }: { versions: readonly VersionChanges[] }) {
  const language = useLanguage();
  return versions.map(({ version, changes }) => (
    <View key={version} style={styles.version}>
      {versions.length > 1 && <Txt kind="small">{version}</Txt>}
      {changes.map(({ title, text }) => (
        <View key={title.en} style={styles.change} accessible>
          <Txt color={COLOR.chalk}>{title[language]}</Txt>
          <Txt kind="small">{text[language]}</Txt>
        </View>
      ))}
    </View>
  ));
}

const styles = StyleSheet.create({
  version: { paddingHorizontal: MARGIN, paddingTop: 10, paddingBottom: 18, gap: 18 },
  change: { gap: 3 },
});
