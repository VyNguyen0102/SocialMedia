import { app, dialog, Menu, Tray, type BrowserWindow } from 'electron';
import type { MainI18n } from './i18n';
import type { SettingsRepository } from './settings/repository';
import { trayIcon } from './tray-icon';

export interface AppTray {
  /** Closing this window hides it, so the scheduler goes on. */
  keepRunning(win: BrowserWindow): void;
}

export function createTray(
  settings: SettingsRepository,
  { t, onLanguageChanged }: MainI18n,
  openWindow: () => void,
): AppTray {
  const tray = new Tray(trayIcon(process.platform));
  tray.setToolTip(app.getName());
  if (process.platform !== 'darwin') tray.on('click', openWindow);

  const update = (): void => {
    const paused = settings.get('scheduler.paused');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { id: 'open', label: t('tray.open'), click: openWindow },
        {
          id: 'pause',
          label: paused ? t('scheduler.resume') : t('scheduler.pause'),
          click: () => settings.set('scheduler.paused', !paused),
        },
        { type: 'separator' },
        { id: 'quit', label: t('tray.quit'), click: () => app.quit() },
      ]),
    );
  };
  update();
  onLanguageChanged(update);
  settings.onChange((key) => {
    if (key === 'scheduler.paused') update();
  });

  let quitting = false;
  app.on('before-quit', () => (quitting = true));

  return {
    keepRunning(win) {
      const hide = (): void => {
        if (quitting || win.isDestroyed()) return;
        if (!win.isFullScreen()) return win.hide();
        // Hiding a full-screen window leaves an empty space on macOS.
        win.once('leave-full-screen', () => {
          if (!quitting && !win.isDestroyed()) win.hide();
        });
        win.setFullScreen(false);
      };
      win.on('close', (event) => {
        if (quitting) return;
        event.preventDefault();
        if (settings.get('ui.trayNoticeShown')) return hide();
        settings.set('ui.trayNoticeShown', true);
        void dialog
          .showMessageBox(win, { type: 'info', message: t('tray.notice'), buttons: ['OK'] })
          .then(hide);
      });
    },
  };
}
