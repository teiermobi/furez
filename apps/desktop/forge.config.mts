import { execFile } from 'node:child_process';
import { cp, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerDMG } from '@electron-forge/maker-dmg';
import { MakerZIP } from '@electron-forge/maker-zip';
import { PublisherGitHub } from '@electron-forge/publisher-github';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

/**
 * Packaging (M7). Signing and notarisation run only when the Developer ID environment is present:
 *   APPLE_SIGNING_IDENTITY, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID.
 * Releases go to GitHub (GITHUB_REPOSITORY_OWNER / GITHUB_REPOSITORY_NAME, token in GITHUB_TOKEN).
 */
const signing = process.env.APPLE_SIGNING_IDENTITY;
const notarize =
  process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID
    ? {
        appleId: process.env.APPLE_ID,
        appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
        teamId: process.env.APPLE_TEAM_ID,
      }
    : undefined;

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/** exiftool (a Perl script and its library) cannot run from inside the asar; it ships as a resource. */
async function bundleExiftool(): Promise<void> {
  const source = path.join(path.dirname(require.resolve('exiftool-vendored.pl')), 'bin');
  const target = path.join(here, 'resources/exiftool');
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await cp(path.join(source, 'exiftool'), path.join(target, 'exiftool'));
  await cp(path.join(source, 'lib'), path.join(target, 'lib'), { recursive: true });
}

/**
 * Without a Developer ID the app is signed ad hoc. The packager changes Info.plist after Electron's own signature,
 * which breaks the seal; sign the finished bundle again so macOS (keychain, camera access) sees a whole app.
 */
async function signAdHoc(outputPaths: string[]): Promise<void> {
  if (signing || process.platform !== 'darwin') return;
  for (const folder of outputPaths) {
    await promisify(execFile)('codesign', [
      '--force',
      '--deep',
      '--sign',
      '-',
      path.join(folder, 'FUREZ.app'),
    ]);
  }
}

const config: ForgeConfig = {
  hooks: {
    prePackage: bundleExiftool,
    postPackage: async (_config, result) => {
      await signAdHoc(result.outputPaths);
    },
  },
  packagerConfig: {
    name: 'FUREZ',
    executableName: 'FUREZ',
    appBundleId: 'local.furez',
    icon: 'resources/icon',
    appCategoryType: 'public.app-category.photography',
    asar: true,
    darwinDarkModeSupport: true,
    extraResource: [
      '../../packages/bridge-swift/.build/release/fuji-bridge',
      'resources/exiftool',
      'resources/oberflaeche',
      // The texts of extendInfo in the languages of the app; macOS picks by the language of the Mac.
      'resources/de.lproj',
      'resources/en.lproj',
    ],
    extendInfo: {
      NSCameraUsageDescription: 'FUREZ reads and writes film recipes in your Fujifilm camera over USB.',
      // The helper asks for Bluetooth as part of the app; without this text macOS ends it on the first use.
      NSBluetoothAlwaysUsageDescription:
        'FUREZ transfers film recipes to your Fujifilm camera without a cable and wakes up its Wi-Fi for the photos.',
      // The photos come over the camera's own Wi-Fi.
      NSLocalNetworkUsageDescription: 'FUREZ fetches the photos of your Fujifilm camera over its Wi-Fi.',
    },
    ...(signing ? { osxSign: { identity: signing } } : {}),
    ...(notarize ? { osxNotarize: notarize } : {}),
  },
  rebuildConfig: {},
  makers: [new MakerDMG({ format: 'ULFO' }), new MakerZIP({}, ['darwin'])],
  publishers: [
    new PublisherGitHub({
      repository: {
        owner: process.env.GITHUB_REPOSITORY_OWNER ?? 'teiermobi',
        name: process.env.GITHUB_REPOSITORY_NAME ?? 'furez',
      },
      draft: true,
    }),
  ],
  plugins: [
    new VitePlugin({
      build: [
        { entry: 'src/main/main.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'src/preload/preload.ts', config: 'vite.preload.config.mts', target: 'preload' },
      ],
      renderer: [{ name: 'main_window', config: 'vite.renderer.config.mts' }],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
