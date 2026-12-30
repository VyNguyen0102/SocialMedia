import type { Account } from '../../shared/accounts/types';
import type { ThreadsConnectResult } from '../../shared/threads/types';
import type { AccountsRepository } from '../accounts/repository';
import { tokenName } from '../accounts/token-name';
import { GraphError } from '../facebook/graph-client';
import type { LoginOutcome } from '../facebook/login-window';
import type { SecretStore } from '../secrets/store';
import type { LongToken, ThreadsApp, ThreadsClient } from './client';

const RENEW_BEFORE_MS = 7 * 24 * 60 * 60_000;
const TOKEN_EXPIRED_CODE = 190;

export interface ThreadsConnectDeps {
  accounts: AccountsRepository;
  secrets: Pick<SecretStore, 'setSecret'>;
  getToken: (account: Account) => string | null;
  client: ThreadsClient;
  /** Null if something is not saved yet. */
  getApp: () => ThreadsApp | null;
  login: (app: ThreadsApp, differentAccount: boolean) => Promise<LoginOutcome>;
  transaction: <T>(run: () => T) => T;
  saveAvatar: (accountId: string, url: string) => Promise<string>;
  logError?: (message: string) => void;
}

export interface ThreadsConnect {
  /** accountId: only renew the login of this account. */
  connect(accountId: string | null, differentAccount: boolean): Promise<ThreadsConnectResult>;
  /** Renews a token that ends soon. Returns the token to use from now on. */
  renewToken(account: Account, token: string): Promise<string>;
}

export function createThreadsConnect(deps: ThreadsConnectDeps): ThreadsConnect {
  const { accounts, secrets, getToken, client, getApp, login, transaction, saveAvatar } = deps;
  const { logError = console.error } = deps;

  const saveToken = (account: Account, { token, expiresAt }: LongToken): void => {
    secrets.setSecret('account', account.id, tokenName(account), token);
    accounts.setTokenExpiry(account.id, expiresAt);
  };

  return {
    async connect(accountId, differentAccount) {
      const app = getApp();
      if (!app) return { status: 'not_configured' };
      const outcome = await login(app, differentAccount);
      if (outcome.status !== 'code') return { status: outcome.status };
      try {
        const token = await client.exchangeCode(outcome.code, app);
        const { id, name, pictureUrl } = await client.getProfile(token.token);
        if (accountId !== null && accounts.get(accountId).externalId !== id) {
          return { status: 'other_account' };
        }
        const account = transaction(() => {
          const saved = accounts.upsert({
            ...{ platform: 'threads', type: 'profile', externalId: id, name, status: 'ok' },
          });
          saveToken(saved, token);
          return saved;
        });
        if (pictureUrl !== null) {
          try {
            accounts.setAvatarPath(account.id, await saveAvatar(account.id, pictureUrl));
          } catch (err) {
            logError(`Could not save the avatar of ${account.id}: ${String(err)}`);
          }
        }
        return { status: 'connected' };
      } catch (err) {
        if (!(err instanceof GraphError)) throw err;
        logError(`Threads connection failed: ${err.message}`);
        return { status: 'failed', message: err.message };
      }
    },

    async renewToken(account, token) {
      const expiresAt = accounts.getTokenExpiry(account.id);
      if (expiresAt === null || Date.parse(expiresAt) - Date.now() > RENEW_BEFORE_MS) return token;
      let next: LongToken;
      try {
        next = await client.refresh(token);
      } catch (err) {
        // Without a code, there was no answer. Every refusal means a new login.
        if (!(err instanceof GraphError) || err.code === undefined) throw err;
        throw new GraphError(err.message, TOKEN_EXPIRED_CODE);
      }
      // The user connected the account again meanwhile.
      if (getToken(account) !== token) return token;
      transaction(() => saveToken(account, next));
      return next.token;
    },
  };
}
