import { join } from 'node:path';
import type { BrowserWindowConstructorOptions } from 'electron';

/** Secure defaults for every app window. */
export function mainWindowOptions(): BrowserWindowConstructorOptions {
  return {
    width: 1200,
    height: 800,
    show: false,
    title: 'Social Media Manager',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  };
}
