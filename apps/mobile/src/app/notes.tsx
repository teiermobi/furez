import type { Recipe } from '@frs/domain';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { keep, useRecipe, useStrings } from '../state/library';
import { Field } from '../ui/Field';
import { Group, Passage } from '../ui/Row';
import { Screen } from '../ui/Screen';

/** What belongs to a recipe and never goes to the camera. */
export default function Notes() {
  const t = useStrings();
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = useRecipe(id);
  if (!recipe) return <Redirect href="/" />;
  const { iso = '', exposureCompensation: exposure = '' } = recipe.advice;
  const advise = (part: Recipe['advice']): void => {
    void keep({ ...recipe, advice: { ...recipe.advice, ...part } });
  };
  return (
    <Screen back title={t.recipe.notesTitle}>
      <Group>
        <Field
          label={t.recipe.iso}
          value={iso}
          placeholder={t.recipe.unset}
          onChange={(value) => {
            advise({ iso: value });
          }}
        />
        <Field
          label={t.recipe.exposure}
          value={exposure}
          placeholder={t.recipe.unset}
          onChange={(value) => {
            advise({ exposureCompensation: value });
          }}
        />
      </Group>
      <Group>
        <Field
          label={t.recipe.notes}
          value={recipe.notes}
          placeholder={t.recipe.notesHint}
          long
          onChange={(notes) => {
            void keep({ ...recipe, notes });
          }}
        />
      </Group>
      <Passage>{t.recipe.previewNote}</Passage>
    </Screen>
  );
}
