/**
 * Channel and event names, without any schema: the preload imports only this file, so it stays tiny.
 * `api.ts` checks at compile time that this list and the schema registry name the same channels.
 */
export const CHANNEL_NAMES = [
  'app.info',
  'settings.get',
  'settings.set',
  'claude.setKey',
  'claude.clearKey',
  'claude.suggest',
  'library.list',
  'library.create',
  'library.save',
  'library.duplicate',
  'library.remove',
  'library.importFiles',
  'library.importText',
  'library.accept',
  'library.export',
  'library.fromSlot',
  'library.fromLook',
  'photos.choose',
  'photos.analyze',
  'camera.overview',
  'camera.customSlots',
  'camera.fsSlots',
  'camera.prepare',
  'camera.execute',
  'camera.backup',
  'camera.backups',
  'camera.restore',
  'camera.pending',
  'camera.recover',
  'camera.dismiss',
  'shots.sources',
  'shots.list',
  'shots.details',
  'shots.apps',
  'shots.open',
  'shots.reveal',
  'bluetooth.status',
  'bluetooth.scan',
  'bluetooth.connect',
  'bluetooth.disconnect',
  'bluetooth.tryOut',
  'bluetooth.confirm',
  'bluetooth.slots',
  'bluetooth.prepare',
  'bluetooth.execute',
  'bluetooth.recover',
  'bluetooth.dismiss',
  'interface.status',
  'interface.check',
  'interface.download',
  'interface.write',
  'interface.confirm',
] as const;

export const EVENT_NAMES = [
  'camera.changed',
  'bridge.state',
  'write.step',
  'shots.meta',
  'shots.copy',
  'shots.sources',
  'bluetooth.step',
  'interface.step',
  'language.changed',
] as const;

export const INVOKE = 'frs:invoke';
export const EVENT = 'frs:event';

/** How main tells the preload the language of the window it opens. */
export const LANGUAGE_ARGUMENT = '--furez-language=';
