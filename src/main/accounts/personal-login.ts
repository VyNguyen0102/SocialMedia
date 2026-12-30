import { BrowserWindow, session, type Session } from 'electron';
import type { Account } from '../../shared/accounts/types';
import type { AccountsRepository } from './repository';
import { isUnfinishedLoginUrl, loginUserOf, type Site, type Sites } from './sites';
import { isWebUrl, restrictToWeb } from './web-page';

export interface PersonalLogin {
  /** Opens the login window of an account, or focuses the one that is open. */
  open(account: Account): void;
  close(accountId: string): void;
  /** Writes the cookies of every session used since the start to disk. */
  flush(): Promise<void>;
}

/** Time for the page to start a navigation after it received the login cookie. */
const COOKIE_SETTLE_MS = 1000;

/** Id of the user that a session is logged in as; null when logged out. */
export async function findLoginUser({ cookies }: Session, site: Site): Promise<string | null> {
  return loginUserOf(site, await cookies.get({}));
}

/**
 * Lets the user log in to an account on its website inside its own session. The app
 * only watches for the login cookie; it never fills in or reads the page.
 */
export function createPersonalLogin(
  sites: Sites,
  accounts: AccountsRepository,
  onChanged: () => void,
  /** The window was closed on a normal page before a login was seen. */
  onUnfinished: (accountId: string) => void,
): PersonalLogin {
  const windows = new Map<string, BrowserWindow>();
  const sessions = new Map<string, Session>();
  const ALLOWED_PERMISSIONS = ['fullscreen', 'clipboard-sanitized-write'];

  const openWindow = (account: Account, partition: string): void => {
    const accountSession = session.fromPartition(partition);
    accountSession.setPermissionRequestHandler((_contents, permission, allow) =>
      allow(ALLOWED_PERMISSIONS.includes(permission)),
    );
    accountSession.setPermissionCheckHandler((_contents, permission) =>
      ALLOWED_PERMISSIONS.includes(permission),
    );
    sessions.set(account.id, accountSession);
    const site = sites[account.platform];
    const win = new BrowserWindow({
      width: 1000,
      height: 760,
      title: account.name,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    windows.set(account.id, win);
    const contents = win.webContents;
    let lastUrl = site.loginUrl;
    let finished = false;

    const checkLogin = async (): Promise<void> => {
      const user = await findLoginUser(accountSession, site);
      if (user === null || finished || win.isDestroyed()) return;
      if (!isWebUrl(contents.getURL()) || isUnfinishedLoginUrl(site, contents.getURL())) return;
      finished = true;
      accounts.setExternalId(account.id, user);
      accounts.setStatus(account.id, 'ok');
      await accountSession.cookies.flushStore();
      if (!win.isDestroyed()) win.close();
      onChanged();
    };
    const onNavigate = (): void => {
      if (isWebUrl(contents.getURL())) lastUrl = contents.getURL();
      void checkLogin();
    };
    // The cookie arrives before the page it leads to, which can be a checkpoint.
    // While a page loads, did-navigate and did-stop-loading do the check.
    let settleTimer: NodeJS.Timeout | undefined;
    const onCookieChanged = (): void => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (!win.isDestroyed() && !contents.isLoadingMainFrame()) void checkLogin();
      }, COOKIE_SETTLE_MS);
    };
    accountSession.cookies.on('changed', onCookieChanged);
    contents.on('did-navigate', onNavigate);
    contents.on('did-navigate-in-page', onNavigate);
    contents.on('did-stop-loading', () => void checkLogin());
    restrictToWeb(contents, () => site.loginUrl);
    win.on('closed', () => {
      windows.delete(account.id);
      clearTimeout(settleTimer);
      accountSession.cookies.off('changed', onCookieChanged);
      if (finished) return;
      if (!isUnfinishedLoginUrl(site, lastUrl)) return onUnfinished(account.id);
      accounts.setStatus(account.id, 'checkpoint');
      onChanged();
    });
    // Failures are shown by did-fail-load.
    void win.loadURL(site.loginUrl).catch(() => undefined);
  };

  return {
    open(account) {
      if (account.partition === null) return;
      const existing = windows.get(account.id);
      if (existing) existing.focus();
      else openWindow(account, account.partition);
    },
    close(accountId) {
      sessions.delete(accountId);
      windows.get(accountId)?.destroy();
    },
    async flush() {
      await Promise.all([...sessions.values()].map((s) => s.cookies.flushStore()));
    },
  };
}
