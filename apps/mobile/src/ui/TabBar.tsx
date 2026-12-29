import type { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStrings } from '../state/library';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';
import { COLOR, useAccent } from './theme';
import { Txt } from './Txt';

type BarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

const PLACES: Readonly<Record<string, { icon: IconName; name: 'recipes' | 'camera' | 'settings' }>> = {
  index: { icon: 'image', name: 'recipes' },
  camera: { icon: 'photo', name: 'camera' },
  settings: { icon: 'setup', name: 'settings' },
};

/** The three places, in the black bar under the picture where the camera shows its values. */
export function TabBar({ state, navigateToTab }: BarProps) {
  const t = useStrings();
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom }]} accessibilityRole="tablist">
      {state.routes.map((route, index) => {
        const place = PLACES[route.name];
        if (!place) return null;
        const here = state.index === index;
        return (
          <Press
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={t.tabs[place.name]}
            accessibilityState={{ selected: here }}
            onPress={() => {
              if (!here) navigateToTab(route.key);
            }}
            style={styles.place}
          >
            <Icon name={place.icon} size={26} color={here ? accent : COLOR.dim} />
            <Txt kind="tab" color={here ? COLOR.chalk : COLOR.dim} maxFontSizeMultiplier={1.2}>
              {t.tabs[place.name]}
            </Txt>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', backgroundColor: COLOR.black, paddingTop: 10 },
  place: { flex: 1, minHeight: 52, alignItems: 'center', gap: 5 },
});
