import { basename } from 'node:path';
import type { WebContents } from 'electron';
import type { HealthService } from './health';
import { isCheckpointUrl, isSiteUrl, isUnfinishedLoginUrl, type Site } from './sites';

type MonitoredContents = Pick<WebContents, 'on'> & {
  session: { storagePath: string | null };
};

/** Account id of a session made from an account partition, or null. */
export function accountIdOfSession({ storagePath }: { storagePath: string | null }): string | null {
  return (storagePath && /^acct-([0-9a-f-]{36})$/.exec(basename(storagePath))?.[1]) || null;
}

/** Keeps an account's status in step with the pages of its website that its session shows. */
export function monitorSession(
  contents: MonitoredContents,
  /** Undefined if the account is gone. */
  siteOf: (accountId: string) => Site | undefined,
  health: Pick<HealthService, 'enteredCheckpoint' | 'visitedPage'>,
): void {
  const accountId = accountIdOfSession(contents.session);
  if (accountId === null) return;

  const entered = (url: string): boolean => {
    const site = siteOf(accountId);
    if (!site || !isSiteUrl(site, url) || !isCheckpointUrl(site, url)) return false;
    health.enteredCheckpoint(accountId);
    return true;
  };
  const arrived = (url: string): void => {
    const site = siteOf(accountId);
    if (!site || !isSiteUrl(site, url)) return;
    if (entered(url) || isUnfinishedLoginUrl(site, url)) return;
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
