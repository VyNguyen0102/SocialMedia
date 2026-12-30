import { tokenName } from '../accounts/token-name';
import type { ConnectResult, LoginFailure, ReconnectResult } from '../../shared/facebook/types';
import type { AccountsRepository } from '../accounts/repository';
import type { SecretStore } from '../secrets/store';
import {
  GraphError,
  type GraphClient,
  type GraphPlatform,
  type PageWithToken,
} from './graph-client';
import type { LoginOutcome } from './login-window';

export interface FacebookConnectDeps {
  accounts: AccountsRepository;
  secrets: Pick<SecretStore, 'setSecret'>;
  /** Null values are not saved yet. */
  getCredentials: () => { appId: string | null; appSecret: string | null };
  createClient: () => GraphClient;
  login: (
    appId: string,
    differentAccount: boolean,
    platform: GraphPlatform,
  ) => Promise<LoginOutcome>;
  /** Runs a function in one database transaction. */
  transaction: <T>(run: () => T) => T;
  /** Downloads a picture and returns its path relative to userData. */
  saveAvatar: (accountId: string, url: string) => Promise<string>;
  logError?: (message: string) => void;
}

export interface FacebookConnect {
  /** Logs in and finds the user's pages or Instagram accounts. Creates no account yet. */
  connect(differentAccount: boolean, platform?: GraphPlatform): Promise<ConnectResult>;
  /** Logs in and replaces the token of a connected page. Adds no account. */
  reconnect(accountId: string, differentAccount: boolean): Promise<ReconnectResult>;
  /** Saves pages found by the last connect() call. */
  savePages(ids: string[]): Promise<number>;
}

export function createFacebookConnect({
  accounts,
  secrets,
  getCredentials,
  createClient,
  login,
  transaction,
  saveAvatar,
  logError = console.error,
}: FacebookConnectDeps): FacebookConnect {
  // Kept here because page tokens must not reach the renderer.
  let found = new Map<string, PageWithToken>();
  let foundOn: GraphPlatform = 'facebook';

  const findPages = async (
    differentAccount: boolean,
    platform: GraphPlatform,
  ): Promise<{ status: 'ok'; pages: PageWithToken[]; missingScopes: string[] } | LoginFailure> => {
    const { appId, appSecret } = getCredentials();
    if (!appId || !appSecret) {
      const missing: ('appId' | 'appSecret')[] = [];
      if (!appId) missing.push('appId');
      if (!appSecret) missing.push('appSecret');
      return { status: 'not_configured', missing };
    }
    const outcome = await login(appId, differentAccount, platform);
    if (outcome.status !== 'code') return { status: outcome.status };
    try {
      const client = createClient();
      const userToken = await client.exchangeCode(outcome.code, { appId, appSecret });
      const missingScopes = await client.missingScopes(userToken, platform);
      return { status: 'ok', pages: await client.listPages(userToken, platform), missingScopes };
    } catch (err) {
      if (!(err instanceof GraphError)) throw err;
      logError(`Facebook connection failed: ${err.message}`);
      return { status: 'failed', message: err.message };
    }
  };

  return {
    async connect(differentAccount, platform = 'facebook') {
      found = new Map();
      foundOn = platform;
      const result = await findPages(differentAccount, platform);
      if (result.status !== 'ok') return result;
      const { pages, missingScopes } = result;
      if (pages.length === 0) return { status: 'no_pages', missingScopes };
      found = new Map(pages.map((page) => [page.id, page]));
      return { status: 'pages', pages: pages.map(({ id, name }) => ({ id, name })), missingScopes };
    },

    async reconnect(accountId, differentAccount) {
      const account = accounts.get(accountId);
      const platform = account.platform === 'instagram' ? 'instagram' : 'facebook';
      const result = await findPages(differentAccount, platform);
      if (result.status !== 'ok') return result;
      const page = result.pages.find(({ id }) => id === account.externalId);
      if (!page) return { status: 'page_not_found' };
      transaction(() => {
        secrets.setSecret('account', accountId, tokenName(account), page.token);
        accounts.setStatus(accountId, 'ok');
      });
      return { status: 'reconnected' };
    },

    async savePages(ids) {
      const pages = ids.map((id) => found.get(id)).filter((page) => page !== undefined);
      const saved = transaction(() =>
        pages.map((page) => {
          const account = accounts.upsert({
            platform: foundOn,
            type: foundOn === 'instagram' ? 'business' : 'fanpage',
            externalId: page.id,
            name: page.name,
            status: 'ok',
          });
          secrets.setSecret('account', account.id, tokenName(account), page.token);
          return { accountId: account.id, pictureUrl: page.pictureUrl };
        }),
      );
      found = new Map();

      await Promise.all(
        saved.map(async ({ accountId, pictureUrl }) => {
          if (!pictureUrl) return;
          try {
            accounts.setAvatarPath(accountId, await saveAvatar(accountId, pictureUrl));
          } catch (err) {
            // The page works without a picture; the list shows its initials.
            logError(`Could not save the avatar of ${accountId}: ${String(err)}`);
          }
        }),
      );
      return saved.length;
    },
  };
}
