import { basename } from 'node:path';
import type { WebContents } from 'electron';
import type { HealthService } from './health';
import { isUnfinishedLoginUrl } from './personal-login';

type MonitoredContents = Pick<WebContents, 'on'> & {
  session: { storagePath: string | null };
};

/** Account id of a session made from an account partition, or null. */
export function accountIdOfSession({ storagePath }: { storagePath: string | null }): string | null {
  return (storagePath && /^acct-([0-9a-f-]{36})$/.exec(basename(storagePath))?.[1]) || null;
}

function isFacebookUrl(url: string, domain: string): boolean {
  if (!URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/** Keeps an account's status in step with the Facebook pages its session shows. */
export function monitorSession(
  contents: MonitoredContents,
  facebookDomain: string,
  health: Pick<HealthService, 'enteredCheckpoint' | 'visitedPage'>,
): void {
  const accountId = accountIdOfSession(contents.session);
  if (accountId === null) return;

  const entered = (url: string): boolean => {
    if (!isFacebookUrl(url, facebookDomain)) return false;
    if (!/\/checkpoint(\/|$)/.test(new URL(url).pathname)) return false;
    health.enteredCheckpoint(accountId);
    return true;
  };
  const arrived = (url: string): void => {
    if (entered(url) || !isFacebookUrl(url, facebookDomain) || isUnfinishedLoginUrl(url)) return;
    void health.visitedPage(accountId);
  };

  contents.on('did-redirect-navigation', (details) => {
    // A redirect may lead on to a checkpoint, so it never ends one.
    if (details.isMainFrame) entered(details.url);
  });
  contents.on('did-navigate', (_event, url) => arrived(url));
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) arrived(url);
  });
}
