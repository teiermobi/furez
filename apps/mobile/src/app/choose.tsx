import { router, useLocalSearchParams } from 'expo-router';
import { useApp, useStrings } from '../state/library';
import { Group, Row } from '../ui/Row';
import { Screen } from '../ui/Screen';

/** Which recipe goes on a slot. */
export default function Choose() {
  const t = useStrings();
  const { slot } = useLocalSearchParams<{ slot: string }>();
  const recipes = useApp((state) => state.recipes);
  return (
    <Screen back title={t.camera.choose(slot)}>
      <Group>
        {recipes.map((recipe) => (
          <Row
            key={recipe.id}
            label={recipe.name}
            value={t.values.films[recipe.settings.filmSimulation]}
            leads
            onPress={() => {
              router.replace(`/transfer?slot=${slot}&recipe=${recipe.id}`);
            }}
          />
        ))}
      </Group>
    </Screen>
  );
}
