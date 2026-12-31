/* eslint-disable */
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

/*
 * The app shares packages/domain and packages/application with the Mac app, but not its node_modules: React Native
 * needs exactly its own React, so this folder has a lockfile of its own. Metro therefore learns here where the shared
 * packages are, and that whatever they import comes from this folder's node_modules.
 */
const packages = path.resolve(__dirname, '../../packages');
const SHARED = {
  '@frs/domain': path.join(packages, 'domain/src/index.ts'),
  '@frs/application': path.join(packages, 'application/src/index.ts'),
  '@frs/collection': path.resolve(__dirname, '../../recipes/collection.json'),
  '@frs/changes': path.resolve(__dirname, '../../camera/x-e5/changes.json'),
};
const MAPS = '@frs/domain/maps/';

const config = getDefaultConfig(__dirname);
config.watchFolders = [
  path.join(packages, 'domain'),
  path.join(packages, 'application'),
  path.dirname(SHARED['@frs/collection']),
  path.dirname(SHARED['@frs/changes']),
];

config.resolver.resolveRequest = (context, name, platform) => {
  if (SHARED[name]) return { type: 'sourceFile', filePath: SHARED[name] };
  if (name.startsWith(MAPS))
    return { type: 'sourceFile', filePath: path.join(packages, 'domain/maps', name.slice(MAPS.length)) };
  const fromShared = context.originModulePath.startsWith(packages) && !name.startsWith('.');
  const origin = fromShared
    ? { ...context, originModulePath: path.join(__dirname, 'package.json') }
    : context;
  return context.resolveRequest(origin, name, platform);
};

module.exports = config;
