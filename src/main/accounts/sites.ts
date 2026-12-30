import type { Platform } from '../../shared/accounts/types';
import type { FacebookEndpoints } from '../facebook/graph-config';

/** A website that accounts log in to inside the app. */
export interface Site {
  loginUrl: string;
  homeUrl: string;
  /** Without a leading dot. */
  domains: string[];
  /** All of them exist only while the user is logged in. The first one holds the user id. */
  loginCookies: [string, ...string[]];
  /** Paths of the login page, of an account check, and of a login that is not done yet. */
  loginPath: RegExp;
  checkpointPath: RegExp;
  unfinishedPath: RegExp;
}

export type Sites = Record<Platform, Site>;

// Threads uses Instagram accounts, so its pages and cookies have the same names.
// The user id cookie can outlive a login; the session cookie does not.
const META = {
  loginCookies: ['ds_user_id', 'sessionid'] as [string, ...string[]],
  loginPath: /^\/(accounts\/)?login(\/|$)/,
  checkpointPath: /^\/(challenge|checkpoint|accounts\/suspended)(\/|$)/,
  unfinishedPath:
    /^\/(challenge|checkpoint|accounts\/suspended|auth_platform|accounts\/login\/two_factor)(\/|$)/,
};

/** testOverride replaces addresses with a local server; a packaged app must pass undefined. */
export function createSites(
  facebook: Pick<FacebookEndpoints, 'loginUrl' | 'cookieDomain'>,
  testOverride?: string,
): Sites {
  const sites: Sites = {
    facebook: {
      loginUrl: facebook.loginUrl,
      homeUrl: new URL('/', facebook.loginUrl).href,
      domains: [facebook.cookieDomain],
      loginCookies: ['c_user'],
      loginPath: /^\/login(\/|\.php|$)/,
      checkpointPath: /\/checkpoint(\/|$)/,
      unfinishedPath: /\/checkpoint(\/|$)|two_step_verification/,
    },
    instagram: {
      ...META,
      loginUrl: 'https://www.instagram.com/accounts/login/',
      homeUrl: 'https://www.instagram.com/',
      domains: ['instagram.com'],
    },
    threads: {
      ...META,
      loginUrl: 'https://www.threads.com/login',
      homeUrl: 'https://www.threads.com/',
      domains: ['threads.com', 'threads.net'],
    },
  };
  if (testOverride) {
    const changes = JSON.parse(testOverride) as Partial<Record<Platform, Partial<Site>>>;
    for (const platform of ['instagram', 'threads'] as const) {
      sites[platform] = { ...sites[platform], ...changes[platform] };
    }
  }
  return sites;
}

function pathOf(url: string): string {
  return URL.canParse(url) ? new URL(url).pathname : '';
}

function isOnDomain(host: string, { domains }: Site): boolean {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export const isSiteUrl = (site: Site, url: string): boolean =>
  URL.canParse(url) && isOnDomain(new URL(url).hostname, site);
export const isLoginUrl = (site: Site, url: string): boolean => site.loginPath.test(pathOf(url));
export const isCheckpointUrl = (site: Site, url: string): boolean =>
  site.checkpointPath.test(pathOf(url));
/** The user still has something to confirm, even if the login cookies are there. */
export const isUnfinishedLoginUrl = (site: Site, url: string): boolean =>
  site.unfinishedPath.test(pathOf(url));

/** Id of the user that the cookies are logged in as; null when logged out. */
export function loginUserOf(
  site: Site,
  cookies: { name: string; value: string; domain?: string | undefined }[],
): string | null {
  const values = site.loginCookies.map(
    (name) =>
      cookies.find(
        (cookie) =>
          cookie.name === name &&
          cookie.value !== '' &&
          isOnDomain(cookie.domain?.replace(/^\./, '') ?? '', site),
      )?.value,
  );
  return values.every((value) => value !== undefined) ? (values[0] ?? null) : null;
}
