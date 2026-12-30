import { getJson, type Fetch } from '../facebook/graph-client';

export interface ThreadsEndpoints {
  authorizeUrl: string;
  apiBase: string;
}

const PRODUCTION: ThreadsEndpoints = {
  authorizeUrl: 'https://threads.com/oauth/authorize',
  apiBase: 'https://graph.threads.com',
};

/** Tests replace the endpoints with a local server; a packaged app never does. */
export function getThreadsEndpoints(override: string | undefined): ThreadsEndpoints {
  return override ? { ...PRODUCTION, ...(JSON.parse(override) as ThreadsEndpoints) } : PRODUCTION;
}

export interface ThreadsApp {
  appId: string;
  appSecret: string;
  redirectUri: string;
}

export interface LongToken {
  token: string;
  /** ISO time. */
  expiresAt: string;
}

export interface ThreadsProfile {
  id: string;
  name: string;
  pictureUrl: string | null;
}

export interface ThreadsClient {
  loginUrl(app: ThreadsApp, state: string): string;
  /** Turns a login code into a token for 60 days. */
  exchangeCode(code: string, app: ThreadsApp): Promise<LongToken>;
  /** A new token for 60 days. The old one must be older than a day. */
  refresh(token: string): Promise<LongToken>;
  getProfile(token: string): Promise<ThreadsProfile>;
}

export const THREADS_VERSION = 'v1.0';

export function createThreadsClient(
  { authorizeUrl, apiBase }: ThreadsEndpoints,
  fetch: Fetch,
): ThreadsClient {
  const endpoint = (path: string, params: Record<string, string>): URL => {
    const url = new URL(`${apiBase}/${path}`);
    url.search = new URLSearchParams(params).toString();
    return url;
  };
  const longToken = async (url: URL): Promise<LongToken> => {
    const answer = await getJson<{ access_token: string; expires_in: number }>(fetch, url);
    const expiresAt = new Date(Date.now() + answer.expires_in * 1000).toISOString();
    return { token: answer.access_token, expiresAt };
  };

  return {
    loginUrl({ appId, redirectUri }, state) {
      const url = new URL(authorizeUrl);
      url.search = new URLSearchParams({
        ...{ client_id: appId, redirect_uri: redirectUri, response_type: 'code', state },
        scope: 'threads_basic,threads_content_publish',
      }).toString();
      return url.href;
    },
    async exchangeCode(code, { appId, appSecret, redirectUri }) {
      const body = new URLSearchParams({
        ...{ client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code },
        grant_type: 'authorization_code',
      });
      const short = await getJson<{ access_token: string }>(
        fetch,
        endpoint('oauth/access_token', {}),
        { method: 'POST', body },
      );
      return longToken(
        endpoint('access_token', {
          ...{ grant_type: 'th_exchange_token', client_secret: appSecret },
          access_token: short.access_token,
        }),
      );
    },
    refresh: (token) =>
      longToken(
        endpoint('refresh_access_token', { grant_type: 'th_refresh_token', access_token: token }),
      ),
    async getProfile(token) {
      const profile = await getJson<{
        id: string;
        username?: string;
        name?: string;
        threads_profile_picture_url?: string;
      }>(
        fetch,
        endpoint(`${THREADS_VERSION}/me`, {
          fields: 'id,username,name,threads_profile_picture_url',
          access_token: token,
        }),
      );
      return {
        id: profile.id,
        name: profile.username || profile.name || profile.id,
        pictureUrl: profile.threads_profile_picture_url ?? null,
      };
    },
  };
}
