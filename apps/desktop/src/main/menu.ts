import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import type { Strings } from '../shared/i18n';

/**
 * The menu bar in the language of the app. Electron's own menu only speaks English, so every entry is named here; what
 * it does comes from its role. `simulator` stands between View and Window while the app runs without a camera.
 */
export function showMenu(t: Strings, simulator?: MenuItemConstructorOptions): void {
  const { menu } = t;
  const line: MenuItemConstructorOptions = { type: 'separator' };
  const template: MenuItemConstructorOptions[] = [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about', label: menu.about(app.name) },
        line,
        { role: 'services', label: menu.services },
        line,
        { role: 'hide', label: menu.hide(app.name) },
        { role: 'hideOthers', label: menu.hideOthers },
        { role: 'unhide', label: menu.showAll },
        line,
        { role: 'quit', label: menu.quit(app.name) },
      ],
    },
    { role: 'fileMenu', label: menu.file, submenu: [{ role: 'close', label: menu.close }] },
    {
      role: 'editMenu',
      label: menu.edit,
      submenu: [
        { role: 'undo', label: menu.undo },
        { role: 'redo', label: menu.redo },
        line,
        { role: 'cut', label: menu.cut },
        { role: 'copy', label: menu.copy },
        { role: 'paste', label: menu.paste },
        { role: 'pasteAndMatchStyle', label: menu.pasteMatchStyle },
        { role: 'delete', label: menu.remove },
        { role: 'selectAll', label: menu.selectAll },
        line,
        {
          label: menu.speech,
          submenu: [
            { role: 'startSpeaking', label: menu.startSpeaking },
            { role: 'stopSpeaking', label: menu.stopSpeaking },
          ],
        },
      ],
    },
    {
      role: 'viewMenu',
      label: menu.view,
      submenu: [
        { role: 'reload', label: menu.reload },
        { role: 'forceReload', label: menu.forceReload },
        { role: 'toggleDevTools', label: menu.devTools },
        line,
        { role: 'resetZoom', label: menu.actualSize },
        { role: 'zoomIn', label: menu.zoomIn },
        { role: 'zoomOut', label: menu.zoomOut },
        line,
        { role: 'togglefullscreen', label: menu.fullScreen },
      ],
    },
    ...(simulator ? [simulator] : []),
    {
      role: 'windowMenu',
      label: menu.window,
      submenu: [
        { role: 'minimize', label: menu.minimize },
        { role: 'zoom', label: menu.zoom },
        line,
        { role: 'front', label: menu.front },
      ],
    },
    // macOS adds its search field here.
    { role: 'help', label: menu.help, submenu: [] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
