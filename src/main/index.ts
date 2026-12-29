import { join } from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { sendEvent } from './ipc/events';
import { createAppHandlers } from './ipc/handlers';
import { registerIpcHandlers } from './ipc/register';
import { mainWindowOptions } from './window';

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow(mainWindowOptions());

  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => {
    sendEvent(win.webContents, 'app:ready', { version: app.getVersion() });
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

void app.whenReady().then(() => {
  registerIpcHandlers(ipcMain, createAppHandlers(app));
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
