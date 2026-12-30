import type { Account, CheckReason } from '../../shared/accounts/types';
import { GraphError } from '../facebook/graph-client';
import type { AccountsRepository } from './repository';

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_PARALLEL = 5;

/** Graph error codes that mean the page needs a new login. Others are temporary. */
const REASON_BY_GRAPH_CODE: Partial<Record<number, CheckReason>> = {
  190: 'TOKEN_EXPIRED',
  10: 'PERMISSION_REVOKED',
  200: 'PERMISSION_REVOKED',
  100: 'PAGE_UNAVAILABLE',
};

export interface HealthDeps {
  accounts: AccountsRepository;
  /** Null if no readable token is stored. */
  getPageToken: (account: Account) => string | null;
  /** Renews a token that ends soon, and returns the one to use. Rejects with a GraphError. */
  renewToken?: (account: Account, token: string) => Promise<string>;
  /** Rejects with a GraphError if the page cannot be read. */
  checkPage: (pageId: string, token: string, account: Account) => Promise<void>;
  /** User id of the session's login cookies; null when logged out. */
  getLoginUser: (partition: string, account: Account) => Promise<string | null>;
  /** A status changed, or a run started or ended. */
  onChanged: () => void;
}

export interface HealthService {
  /** Checks all accounts now and every 6 hours. */
  start(): void;
  stop(): void;
  /** Checks all accounts. Returns the active run if there is one. */
  checkNow(): Promise<void>;
  isRunning(): boolean;
  checkAccount(accountId: string): Promise<void>;
  /** The account's session is on a checkpoint page. */
  enteredCheckpoint(accountId: string): void;
  /** The account's session is on a normal page of its website. */
  visitedPage(accountId: string): Promise<void>;
}

export function createHealthService(deps: HealthDeps): HealthService {
  const { accounts, getPageToken, renewToken, checkPage, getLoginUser, onChanged } = deps;
  let run: Promise<void> | null = null;
  let timer: NodeJS.Timeout | undefined;

  const find = (id: string): Account | undefined => accounts.list().find((a) => a.id === id);

  const checkApiAccount = async (account: Account): Promise<void> => {
    let token = getPageToken(account);
    let reason: CheckReason | null = null;
    let failure: string | null = null;
    if (token === null || account.externalId === null) {
      reason = 'TOKEN_EXPIRED';
    } else {
      try {
        if (renewToken) token = await renewToken(account, token);
        await checkPage(account.externalId, token, account);
      } catch (err) {
        const code = err instanceof GraphError ? err.code : undefined;
        reason = (code !== undefined && REASON_BY_GRAPH_CODE[code]) || null;
        if (!reason) failure = err instanceof Error ? err.message : String(err);
      }
      // The user reconnected the page meanwhile, so this answer is about an old token.
      if (getPageToken(account) !== token) return;
    }
    if (failure !== null) accounts.recordCheckFailure(account.id, failure);
    else accounts.recordCheck(account.id, reason ? 'token_expired' : 'ok', reason);
  };

  const checkProfile = async (account: Account, partition: string): Promise<void> => {
    const user = await getLoginUser(partition, account);
    // Read again: the session may have reached a checkpoint meanwhile. The
    // cookie stays valid during a checkpoint, so it never ends one.
    const inCheckpoint = find(account.id)?.status === 'checkpoint';
    const status = user !== null ? (inCheckpoint ? 'checkpoint' : 'ok') : 'logged_out';
    accounts.recordCheck(account.id, status, null);
  };

  const check = async (account: Account): Promise<void> => {
    try {
      if (account.partition !== null) await checkProfile(account, account.partition);
      else await checkApiAccount(account);
    } catch (err) {
      accounts.recordCheckFailure(account.id, err instanceof Error ? err.message : String(err));
    }
  };

  const checkAll = async (): Promise<void> => {
    const queue = accounts.list();
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next; next = queue.shift()) await check(next);
    };
    await Promise.all(Array.from({ length: MAX_PARALLEL }, worker));
  };

  const service: HealthService = {
    start() {
      void service.checkNow();
      timer = setInterval(() => void service.checkNow(), CHECK_INTERVAL_MS);
    },
    stop: () => clearInterval(timer),

    checkNow() {
      if (run) return run;
      run = checkAll().finally(() => {
        run = null;
        onChanged();
      });
      onChanged();
      return run;
    },
    isRunning: () => run !== null,

    async checkAccount(accountId) {
      const account = find(accountId);
      if (!account) return;
      await check(account);
      onChanged();
    },

    enteredCheckpoint(accountId) {
      const account = find(accountId);
      if (!account || account.status === 'checkpoint') return;
      accounts.setStatus(accountId, 'checkpoint');
      onChanged();
    },

    async visitedPage(accountId) {
      const before = find(accountId);
      if (!before || before.partition === null) return;
      // Without the cookie this is the login page.
      const user = await getLoginUser(before.partition, before);
      const now = find(accountId);
      // The session went on to a checkpoint meanwhile.
      if (!now || (now.status === 'checkpoint' && before.status !== 'checkpoint')) return;
      const status = user === null ? 'logged_out' : 'ok';
      if (now.status === status && (user === null || now.externalId === user)) return;
      if (user !== null) accounts.setExternalId(accountId, user);
      accounts.setStatus(accountId, status);
      onChanged();
    },
  };
  return service;
}
