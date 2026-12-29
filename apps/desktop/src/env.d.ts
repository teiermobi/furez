/// <reference types="vite/client" />
/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />
import type { PreloadApi } from './preload/preload';

declare global {
  interface Window {
    frs: PreloadApi;
  }
}
