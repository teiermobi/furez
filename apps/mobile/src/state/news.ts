import { InterfaceNews, type InterfaceNewsState } from '@frs/application';
import changes from '@frs/changes';
import { Paths } from 'expo-file-system';
import { create } from 'zustand';
import { releases } from '../camera/releases';
import { FolderInterface } from '../core/stores';
import { DeviceFolder } from '../storage/device-folder';
import { clock } from './library';

export const news = new InterfaceNews({
  releases,
  store: new FolderInterface(new DeviceFolder(`${Paths.document.uri}/app`)),
  clock,
  bundled: changes,
  changed: () => void showNews(),
});

/** Whether there is a FUREZ that the camera does not have yet, and what is new in it. */
export const useNews = create<InterfaceNewsState>(() => ({
  version: null,
  fresh: false,
  changes: [],
  installed: null,
  newest: null,
}));

async function showNews(): Promise<void> {
  useNews.setState(await news.view());
}

/** What the phone knows at once, and then what GitHub says, if an hour has gone by. */
export async function lookForVersion(): Promise<void> {
  await showNews();
  await news.lookByItself();
}

/** A test build finds what its camera has at the first look since it was opened, and something newer at the second. */
export async function rehearseNews(): Promise<void> {
  await news.look();
  await news.look();
}
