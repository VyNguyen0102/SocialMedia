import type { FacebookPage } from '../../shared/facebook/types';
import type { GraphConfig } from './graph-config';

export type Fetch = (
  url: string,
  init?: { method?: string; body?: FormData; signal?: AbortSignal },
) => Promise<Response>;

export interface PageWithToken extends FacebookPage {
  token: string;
  pictureUrl: string | null;
}

export interface AppCredentials {
  appId: string;
  appSecret: string;
}

/**
 * pages_show_list does not return pages owned by a Business Portfolio without
 * business_management.
 */
export const SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'business_management',
] as const;

/** The message is safe to show and log: it contains none of the request's secrets. */
export class GraphError extends Error {
  override name = 'GraphError';

  constructor(
    message: string,
    /** Graph's error code; not set for network and server errors. */
    readonly code?: number,
  ) {
    super(message);
  }
}

interface PageData {
  data: {
    id: string;
    name: string;
    access_token: string;
    picture?: { data?: { url?: string } };
  }[];
  paging?: { next?: string };
}

const SECRET_PARAMS = ['access_token', 'client_secret', 'code', 'fb_exchange_token'];
const TIMEOUT_MS = 30_000;
const CHECK_TIMEOUT_MS = 15_000;

/** Graph messages can quote the token they reject. */
function withoutSecrets(message: string, url: URL): string {
  return SECRET_PARAMS.map((name) => url.searchParams.get(name))
    .filter((value) => value !== null && value !== '')
    .reduce((text: string, value) => text.replaceAll(value as string, '***'), message);
}

async function getJson<T>(fetch: Fetch, url: URL, timeoutMs = TIMEOUT_MS): Promise<T> {
  let status: number;
  let body: { error?: { message?: string; code?: number } } | null;
  try {
    const response = await fetch(url.href, { signal: AbortSignal.timeout(timeoutMs) });
    status = response.status;
    body = (await response.json().catch(() => null)) as typeof body;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new GraphError(`Network error: ${withoutSecrets(reason, url)}`);
  }
  if (body?.error) {
    throw new GraphError(
      withoutSecrets(body.error.message ?? `HTTP ${status}`, url),
      status < 500 ? body.error.code : undefined,
    );
  }
  if (body === null || status >= 400) throw new GraphError(`Unexpected answer: HTTP ${status}`);
  return body as T;
}

export interface GraphClient {
  /** Turns a login code into a long-lived user token. */
  exchangeCode(code: string, app: AppCredentials): Promise<string>;
  /** Requested scopes that the user declined or was not asked for. */
  missingScopes(userToken: string): Promise<string[]>;
  /** All pages the user gave access to. Their tokens do not expire. */
  listPages(userToken: string): Promise<PageWithToken[]>;
  /** Rejects if the token can no longer read its page. */
  checkPage(pageId: string, pageToken: string): Promise<void>;
}

export function createGraphClient(config: GraphConfig, fetch: Fetch): GraphClient {
  const endpoint = (path: string, params: Record<string, string>): URL => {
    const url = new URL(`${config.graphBase}/${config.version}/${path}`);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return url;
  };

  return {
    async exchangeCode(code, { appId, appSecret }) {
      const app = { client_id: appId, client_secret: appSecret };
      const short = await getJson<{ access_token: string }>(
        fetch,
        endpoint('oauth/access_token', { ...app, redirect_uri: config.redirectUrl, code }),
      );
      // Only page tokens that come from a long-lived user token never expire.
      const long = await getJson<{ access_token: string }>(
        fetch,
        endpoint('oauth/access_token', {
          ...app,
          grant_type: 'fb_exchange_token',
          fb_exchange_token: short.access_token,
        }),
      );
      return long.access_token;
    },

    async missingScopes(userToken) {
      const { data } = await getJson<{ data: { permission: string; status: string }[] }>(
        fetch,
        endpoint('me/permissions', { access_token: userToken }),
      );
      const granted = new Set(data.filter((p) => p.status === 'granted').map((p) => p.permission));
      return SCOPES.filter((scope) => !granted.has(scope));
    },

    async listPages(userToken) {
      const pages = new Map<string, PageWithToken>();
      let next: URL | null = endpoint('me/accounts', {
        fields: 'id,name,access_token,picture{url}',
        limit: '100',
        access_token: userToken,
      });
      while (next) {
        const answer: PageData = await getJson<PageData>(fetch, next);
        for (const page of answer.data) {
          pages.set(page.id, {
            id: page.id,
            name: page.name,
            token: page.access_token,
            pictureUrl: page.picture?.data?.url ?? null,
          });
        }
        next = answer.paging?.next ? new URL(answer.paging.next) : null;
      }
      return [...pages.values()];
    },

    async checkPage(pageId, pageToken) {
      const url = endpoint(encodeURIComponent(pageId), { fields: 'id', access_token: pageToken });
      await getJson(fetch, url, CHECK_TIMEOUT_MS);
    },
  };
}
