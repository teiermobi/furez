import type { CollectionEntry } from '@frs/domain';
import { router } from 'expo-router';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useCollection, useLanguage, useSeen, useTaken } from '../../state/collection';
import { useStrings } from '../../state/library';
import { Icon } from '../../ui/Icon';
import { PhotoRow } from '../../ui/PhotoRow';
import { Screen } from '../../ui/Screen';
import { COLOR, MARGIN, useAccent } from '../../ui/theme';
import { Txt } from '../../ui/Txt';

/** The recipes of FUREZ, to take from. */
export default function Collection() {
  const t = useStrings();
  const language = useLanguage();
  const { sections, fresh } = useCollection();
  const taken = useTaken();
  useSeen();
  return (
    <Screen back title={t.collection.title}>
      {sections.map(({ id, name, recipes }) => (
        <View key={id} style={styles.section}>
          {name && (
            <Txt color={COLOR.dim} accessibilityRole="header" style={styles.heading}>
              {name[language]}
            </Txt>
          )}
          {recipes.map((recipe) => (
            <Row
              key={recipe.id}
              recipe={recipe}
              fresh={fresh.includes(recipe.id)}
              taken={taken.has(recipe.id)}
            />
          ))}
        </View>
      ))}
    </Screen>
  );
}

const Row = memo(function Row({
  recipe: { id, name, purpose, scenes, settings },
  fresh,
  taken,
}: {
  recipe: CollectionEntry;
  fresh: boolean;
  taken: boolean;
}) {
  const t = useStrings();
  const accent = useAccent();
  const language = useLanguage();
  const sign = taken ? t.collection.taken : fresh ? t.collection.fresh : undefined;
  return (
    <PhotoRow
      scene={scenes[0] ?? 'landscape'}
      settings={settings}
      name={name[language]}
      beside={
        taken ? (
          <Icon name="check" size={17} color={COLOR.dim} line={1.8} />
        ) : (
          fresh && (
            <Txt kind="small" color={accent}>
              {t.collection.fresh}
            </Txt>
          )
        )
      }
      line={purpose[language]}
      lines={2}
      label={[name[language], purpose[language], sign].filter(Boolean).join(', ')}
      onPress={() => {
        router.push(`/collection/${id}`);
      }}
    />
  );
});

const styles = StyleSheet.create({
  section: { paddingBottom: 22 },
  heading: { paddingHorizontal: MARGIN, paddingBottom: 8 },
});
