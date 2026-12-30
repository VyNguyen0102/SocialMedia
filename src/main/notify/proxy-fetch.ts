import { session } from 'electron';
import type { TelegramDeps } from './telegram';

/** Fetches through the given proxy, or as the system is set up if there is none. */
export function createProxyFetch(getProxyUrl: () => string): TelegramDeps['fetch'] {
  return async (url, init) => {
    // Kept in memory only, apart from the accounts' sessions.
    const own = session.fromPartition('telegram');
    const proxyRules = getProxyUrl();
    await own.setProxy(proxyRules === '' ? { mode: 'system' } : { proxyRules });
    return own.fetch(url, init);
  };
}
