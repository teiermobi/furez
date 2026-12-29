import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { CHANNEL_NAMES, EVENT, EVENT_NAMES, INVOKE, LANGUAGE_ARGUMENT } from '../shared/channels';

/**
 * The window's only door to the app: a fixed list of channels, no Node, no Electron objects. Main checks every
 * payload again with Zod; this list only keeps the renderer from reaching anything else.
 */
const channels = new Set<string>(CHANNEL_NAMES);
const events = new Set<string>(EVENT_NAMES);

const api = {
  /** The language of the app when the window opened. */
  language: process.argv
    .find((argument) => argument.startsWith(LANGUAGE_ARGUMENT))
    ?.slice(LANGUAGE_ARGUMENT.length),
  invoke(channel: string, payload?: unknown): Promise<unknown> {
    if (!channels.has(channel)) return Promise.reject(new Error(`Unknown channel ${channel}`));
    return ipcRenderer.invoke(INVOKE, channel, payload);
  },
  on(name: string, listener: (payload: unknown) => void): () => void {
    if (!events.has(name)) throw new Error(`Unknown event ${name}`);
    const handler = (_event: Electron.IpcRendererEvent, eventName: string, payload: unknown): void => {
      if (eventName === name) listener(payload);
    };
    ipcRenderer.on(EVENT, handler);
    return () => {
      ipcRenderer.removeListener(EVENT, handler);
    };
  },
  /** The file system path of a dropped file (contextIsolation hides File.path). */
  pathForFile(file: File): string {
    return webUtils.getPathForFile(file);
  },
};

contextBridge.exposeInMainWorld('frs', api);

export type PreloadApi = typeof api;
