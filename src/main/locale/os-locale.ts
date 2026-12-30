import { app as electronApp, type App } from 'electron';

export interface OsLocaleDeps {
  app: Pick<App, 'isPackaged' | 'getPreferredSystemLanguages' | 'getLocale'>;
  argv: string[];
}

const FORCE_FLAG = '--force-system-locale=';

/**
 * The only source of the OS locale. Call it after app 'ready'.
 * getLocale() alone is the Chromium UI locale, which can be 'en' on a
 * Vietnamese macOS, so the preferred system languages come first.
 */
export function getOsLocale(
  { app, argv }: OsLocaleDeps = { app: electronApp, argv: process.argv },
): string {
  const forced = app.isPackaged
    ? undefined
    : argv.find((arg) => arg.startsWith(FORCE_FLAG))?.slice(FORCE_FLAG.length);
  return forced || app.getPreferredSystemLanguages()[0] || app.getLocale() || 'en';
}
