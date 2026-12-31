import { NativeTabs } from 'expo-router/native-tabs';
import type { ImageSourcePropType } from 'react-native';
import { useStrings } from '../../state/library';
import { useNews } from '../../state/news';
import { COLOR, FONT, useAccent } from '../../ui/theme';

/* eslint-disable @typescript-eslint/no-require-imports -- pictures come into the bundle this way */
const RECIPES = require('../../../assets/tabs/recipes.png') as ImageSourcePropType;
const PHOTOS = require('../../../assets/tabs/photos.png') as ImageSourcePropType;
const CAMERA = require('../../../assets/tabs/camera.png') as ImageSourcePropType;
const SETTINGS = require('../../../assets/tabs/settings.png') as ImageSourcePropType;
/* eslint-enable @typescript-eslint/no-require-imports */

/**
 * The four places in the system's own bar: glass where the phone has it, with everything that belongs to it, from
 * larger text to less transparency. Older systems get a black bar.
 */
export default function Places() {
  const t = useStrings();
  const accent = useAccent();
  // The dot stays until the camera has it, not only until somebody has read about it.
  const version = useNews((state) => state.version);
  return (
    <NativeTabs
      tintColor={accent}
      iconColor={{ default: COLOR.chalk, selected: accent }}
      labelStyle={{
        default: { fontFamily: FONT.medium, fontSize: 11, color: COLOR.chalk },
        selected: { fontFamily: FONT.medium, fontSize: 11, color: accent },
      }}
      backgroundColor={COLOR.black}
      badgeBackgroundColor={accent}
      blurEffect="none"
      disableTransparentOnScrollEdge
    >
      <NativeTabs.Trigger name="index" contentStyle={BLACK} disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon src={RECIPES} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t.tabs.recipes}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="photos" contentStyle={BLACK} disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon src={PHOTOS} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t.tabs.photos}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="camera"
        contentStyle={BLACK}
        disableAutomaticContentInsets
        accessibilityLabel={
          version === null ? t.tabs.camera : `${t.tabs.camera}, ${t.update.newsTitle(version)}`
        }
      >
        <NativeTabs.Trigger.Icon src={CAMERA} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t.tabs.camera}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={version === null} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings" contentStyle={BLACK} disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon src={SETTINGS} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t.tabs.settings}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

const BLACK = { backgroundColor: COLOR.black };
