import { randomBytes } from 'node:crypto';
import { BrowserWindow, session } from 'electron';
import { SCOPES } from './graph-client';
import type { GraphConfig } from './graph-config';

export type LoginOutcome =
  { status: 'code'; code: string } | { status: 'cancelled' | 'config_error' | 'state_mismatch' };

/** Shared by all page connections and never used by an account. */
export const OAUTH_PARTITION = 'persist:fb-oauth';
export const THREADS_OAUTH_PARTITION = 'persist:threads-oauth';

/** Texts of the pages Facebook shows when the Meta app is not set up for this login. */
const CONFIG_ERROR_TEXTS = [
  'URL blocked',
  "Can't load URL",
  'Can’t load URL',
  'Feature unavailable',
  'Invalid App ID',
];

export function dialogUrl(
  config: GraphConfig,
  appId: string,
  state: string,
  scopes: readonly string[] = SCOPES,
): string {
  const url = new URL(`${config.dialogBase}/${config.version}/dialog/oauth`);
  url.search = new URLSearchParams({
    client_id: appId,
    redirect_uri: config.redirectUrl,
    response_type: 'code',
    state,
    scope: scopes.join(','),
  }).toString();
  return url.href;
}

/** Returns null if the URL is not the redirect that ends the login. */
export function readRedirect(url: string, redirectUrl: string, state: string): LoginOutcome | null {
  if (!URL.canParse(url) || !URL.canParse(redirectUrl)) return null;
  const target = new URL(url);
  const redirect = new URL(redirectUrl);
  if (target.origin !== redirect.origin || target.pathname !== redirect.pathname) return null;
  if (target.searchParams.has('error')) return { status: 'cancelled' };
  if (target.searchParams.get('state') !== state) return { status: 'state_mismatch' };
  const code = target.searchParams.get('code');
  return code ? { status: 'code', code } : { status: 'cancelled' };
}

export function isConfigError(url: string, pageText: string): boolean {
  return (
    (URL.canParse(url) && new URL(url).searchParams.has('error_code')) ||
    CONFIG_ERROR_TEXTS.some((text) => pageText.includes(text))
  );
}

export interface LoginWindowOptions {
  title: string;
  /** Session of the window. */
  partition: string;
  /** Address of the login page for a one-time state. */
  getUrl: (state: string) => string;
  redirectUrl: string;
  /** Forgets who is logged in first. */
  differentAccount: boolean;
}

/** Shows a login dialog and waits until it ends or the user closes it. */
export async function runLoginWindow({
  title,
  partition,
  getUrl,
  redirectUrl,
  differentAccount,
}: LoginWindowOptions): Promise<LoginOutcome> {
  if (differentAccount) await session.fromPartition(partition).clearStorageData();
  const state = randomBytes(24).toString('hex');

  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 720,
      height: 780,
      title,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    const contents = win.webContents;
    let done = false;
    const finish = (outcome: LoginOutcome): void => {
      if (done) return;
      done = true;
      resolve(outcome);
      if (!win.isDestroyed()) win.destroy();
    };

    const onNavigation = (event: { url: string; preventDefault(): void }): void => {
      const outcome = readRedirect(event.url, redirectUrl, state);
      if (!outcome) return;
      event.preventDefault();
      finish(outcome);
    };
    contents.on('will-redirect', onNavigation);
    contents.on('will-navigate', onNavigation);
    contents.on('did-navigate', (_event, url) => {
      const outcome = readRedirect(url, redirectUrl, state);
      if (outcome) finish(outcome);
    });
    contents.on('did-finish-load', () => {
      void contents
        .executeJavaScript('document.body.innerText')
        .then((text: unknown) => {
          if (isConfigError(contents.getURL(), String(text))) finish({ status: 'config_error' });
        })
        .catch(() => undefined); // The window was closed or moved on.
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) void contents.loadURL(url).catch(() => undefined);
      return { action: 'deny' };
    });
    win.on('closed', () => finish({ status: 'cancelled' }));
    void win.loadURL(getUrl(state)).catch(() => undefined);
  });
}
