import { Tabs } from 'expo-router';
import { TabBar } from '../../ui/TabBar';
import { COLOR } from '../../ui/theme';

/** Every place is named here: the router leaves out what a layout does not declare. */
export default function Places() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: COLOR.black } }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="camera" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
