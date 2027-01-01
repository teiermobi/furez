import type { ExpoConfig } from 'expo/config';
import { withPlainPaths } from './plugins/plain-paths.ts';
import english from './src/i18n/system/en.json';

/*
 * Everything Xcode and Gradle need. ios/ and android/ are made from this by `expo prebuild` and never edited by hand.
 */

const BLACK = '#000000';
/** Recipes as files: the same .fujirecipe the Mac app shares. */
const RECIPE_TYPE = 'io.github.teiermobi.furez.recipe';
/** Shared with the Mac app. From ios/, where the Podfile stands. */
const BRIDGE = '../../../packages/bridge-swift';

const config: ExpoConfig = {
  name: 'FUREZ',
  slug: 'furez',
  scheme: 'furez',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  backgroundColor: BLACK,
  icon: './assets/icon.png',
  platforms: ['ios', 'android'],
  // metro.config.js knows where the shared packages are; tsconfig.json says the same to the editor only.
  experiments: { tsconfigPaths: false },
  locales: { de: './src/i18n/system/de.json', en: './src/i18n/system/en.json' },
  ios: {
    bundleIdentifier: 'io.github.teiermobi.furez',
    supportsTablet: false,
    // The photos come over the camera's own Wi-Fi: the app asks iOS to join it. Apple gives that to paid members only.
    ...(process.env.FUREZ_FREE_ACCOUNT === '1'
      ? {}
      : { entitlements: { 'com.apple.developer.networking.HotspotConfiguration': true } }),
    infoPlist: {
      CFBundleAllowMixedLocalizations: true,
      ITSAppUsesNonExemptEncryption: false,
      ...english.ios,
      LSSupportsOpeningDocumentsInPlace: false,
      // The camera says that it has a new picture when nobody looks at the app. Nothing else goes on there.
      UIBackgroundModes: ['bluetooth-central'],
      CFBundleDocumentTypes: [
        {
          CFBundleTypeName: 'FUREZ',
          CFBundleTypeRole: 'Editor',
          LSHandlerRank: 'Owner',
          LSItemContentTypes: [RECIPE_TYPE],
        },
      ],
      UTExportedTypeDeclarations: [
        {
          UTTypeIdentifier: RECIPE_TYPE,
          UTTypeDescription: 'FUREZ',
          UTTypeConformsTo: ['public.data', 'public.content'],
          UTTypeTagSpecification: { 'public.filename-extension': ['fujirecipe'] },
        },
      ],
    },
  },
  android: {
    package: 'io.github.teiermobi.furez',
    // Backups of a camera hold its serial number: nothing of the app goes into the phone's backup.
    allowBackup: false,
    adaptiveIcon: { foregroundImage: './assets/icon-android.png', backgroundColor: BLACK },
  },
  plugins: [
    'expo-router',
    [
      'expo-build-properties',
      {
        ios: {
          deploymentTarget: '16.4',
          extraPods: [
            { name: 'FujiBridgeCore', path: BRIDGE },
            { name: 'FujiBridgeBluetooth', path: BRIDGE },
            { name: 'FujiBridgeWireless', path: BRIDGE },
          ],
        },
      },
    ],
    [
      'expo-font',
      {
        fonts: [
          'node_modules/@expo-google-fonts/geist/400Regular/Geist_400Regular.ttf',
          'node_modules/@expo-google-fonts/geist/500Medium/Geist_500Medium.ttf',
        ],
      },
    ],
    ['expo-splash-screen', { backgroundColor: BLACK, image: './assets/start.png', imageWidth: 108 }],
    ['expo-localization', { supportedLocales: ['de', 'en'], supportsRTL: false }],
    // The system's own picker shows photos to the app one by one, so there is nothing to ask permission for.
    ['expo-image-picker', { photosPermission: false, cameraPermission: false, microphonePermission: false }],
  ],
};

export default withPlainPaths(config);
