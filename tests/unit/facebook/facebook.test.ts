import { describe, expect, it, vi } from 'vitest';
import { isLoginCookie, isUnfinishedLoginUrl } from '../../../src/main/accounts/personal-login';
import { createAccountsRepository } from '../../../src/main/accounts/repository';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createFacebookConnect } from '../../../src/main/facebook/connect';
import { createGraphClient, SCOPES, type Fetch } from '../../../src/main/facebook/graph-client';
import { getFacebookEndpoints, getGraphConfig } from '../../../src/main/facebook/graph-config';
import {
  dialogUrl,
  isConfigError,
  readRedirect,
  type LoginOutcome,
} from '../../../src/main/facebook/login-window';
import { createSettingsRepository } from '../../../src/main/settings/repository';
import { DEFAULT_GRAPH_VERSION } from '../../../src/shared/facebook/types';
import { useTempDb } from '../helpers/temp-db';

vi.mock('electron', () => ({}));

const { openDb } = useTempDb();
const endpoints = getFacebookEndpoints(true, {});
const config = { ...endpoints, version: 'v26.0' };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const page = (id: number, token = `token-${id}`) => ({
  id: String(id),
  name: `Page ${id}`,
  access_token: token,
  picture: { data: { url: `https://cdn.test/${id}.jpg` } },
});

/** Answers like Graph: two pages of 15 accounts by default. */
function graph(overrides: Record<string, () => Response | Promise<Response>> = {}) {
  const calls: URL[] = [];
  const fetch: Fetch = (address) => {
    const url = new URL(address);
    calls.push(url);
    const path = url.pathname.replace(/^\/v[\d.]+\//, '');
    const override = overrides[path];
    if (override) return Promise.resolve().then(override);
    if (path === 'oauth/access_token') {
      const long = url.searchParams.get('grant_type') === 'fb_exchange_token';
      return Promise.resolve(json({ access_token: long ? 'long-user' : 'short-user' }));
    }
    if (path === 'me/permissions') {
      const data = SCOPES.map((permission) => ({ permission, status: 'granted' }));
      return Promise.resolve(json({ data }));
    }
    const second = url.searchParams.has('after');
    const data = Array.from({ length: 15 }, (_, i) => page(i + (second ? 16 : 1)));
    const next = new URL(url);
    next.searchParams.set('after', 'x');
    return Promise.resolve(json({ data, paging: second ? {} : { next: next.href } }));
  };
  return { fetch, calls };
}

function setup(fetch: Fetch, outcome: LoginOutcome = { status: 'code', code: 'the-code' }) {
  const db = openDb();
  migrate(db, bundledMigrations);
  const accounts = createAccountsRepository(() => db);
  const setSecret = vi.fn();
  const saveAvatar = vi.fn((id: string) => Promise.resolve(`avatars/${id}.jpg`));
  const logError = vi.fn();
  const login = vi.fn(() => Promise.resolve(outcome));
  const credentials = { appId: '12345' as string | null, appSecret: 'the-secret' as string | null };
  const facebook = createFacebookConnect({
    accounts,
    secrets: { setSecret },
    getCredentials: () => credentials,
    createClient: () => createGraphClient(config, fetch),
    login,
    transaction: (run) => db.transaction(run)(),
    saveAvatar,
    logError,
  });
  return { accounts, credentials, facebook, logError, login, saveAvatar, setSecret };
}

describe('connecting fanpages', () => {
  it.each([
    [{ appId: null }, ['appId']],
    [{ appSecret: null }, ['appSecret']],
    [{ appId: null, appSecret: null }, ['appId', 'appSecret']],
  ])('TC-1, TC-8: %j opens no login window', async (change, missing) => {
    const t = setup(graph().fetch);
    Object.assign(t.credentials, change);
    expect(await t.facebook.connect(false)).toEqual({ status: 'not_configured', missing });
    expect(t.login).not.toHaveBeenCalled();
  });

  it('TC-2: finds every page and saves the chosen ones', async () => {
    const { fetch, calls } = graph();
    const t = setup(fetch);
    const result = await t.facebook.connect(false);
    expect(result).toMatchObject({ status: 'pages', missingScopes: [] });
    expect('pages' in result && result.pages).toHaveLength(30);
    expect(JSON.stringify(result)).not.toContain('token-');
    expect(calls.map((url) => url.searchParams.get('access_token'))).toEqual([
      null,
      null,
      'long-user',
      'long-user',
      'long-user',
    ]);

    expect(await t.facebook.savePages(['2', '20', 'unknown'])).toBe(2);
    const saved = t.accounts.list();
    expect(saved).toMatchObject([
      { externalId: '2', name: 'Page 2', type: 'fanpage', status: 'ok' },
      { externalId: '20', name: 'Page 20', type: 'fanpage', status: 'ok' },
    ]);
    expect(saved.every((a) => a.avatarPath === `avatars/${a.id}.jpg`)).toBe(true);
    expect(t.setSecret.mock.calls).toEqual([
      ['account', saved[0]?.id, 'fb.page.2', 'token-2'],
      ['account', saved[1]?.id, 'fb.page.20', 'token-20'],
    ]);
  });

  it('TC-5: connecting again replaces the token without a duplicate', async () => {
    let token = 'old-token';
    const t = setup(graph({ 'me/accounts': () => json({ data: [page(123, token)] }) }).fetch);
    await t.facebook.connect(false);
    await t.facebook.savePages(['123']);
    const [first] = t.accounts.list();
    t.accounts.setStatus(first?.id ?? '', 'token_expired');

    token = 'new-token';
    await t.facebook.connect(false);
    await t.facebook.savePages(['123']);
    expect(t.accounts.list()).toMatchObject([{ id: first?.id, status: 'ok' }]);
    expect(t.setSecret).toHaveBeenLastCalledWith('account', first?.id, 'fb.page.123', 'new-token');
  });

  it('TC-6: lists declined and missing permissions only', async () => {
    const permissions = [
      { permission: 'pages_show_list', status: 'granted' },
      { permission: 'pages_read_engagement', status: 'granted' },
      { permission: 'pages_manage_posts', status: 'declined' },
    ];
    const t = setup(graph({ 'me/permissions': () => json({ data: permissions }) }).fetch);
    expect(await t.facebook.connect(false)).toMatchObject({
      missingScopes: ['pages_manage_posts', 'business_management'],
    });
  });

  it('TC-13: reports when there are no pages', async () => {
    const t = setup(graph({ 'me/accounts': () => json({ data: [] }) }).fetch);
    expect(await t.facebook.connect(false)).toEqual({ status: 'no_pages', missingScopes: [] });
  });

  it('TC-14, TC-15: shows Graph and network errors without secrets', async () => {
    const graphError = graph({
      'oauth/access_token': () =>
        json({ error: { message: 'Bad secret the-secret for the-code' } }, 400),
    });
    const failed = setup(graphError.fetch);
    expect(await failed.facebook.connect(false)).toEqual({
      status: 'failed',
      message: 'Bad secret *** for ***',
    });

    const offline = setup(
      graph({
        'me/accounts': () => {
          throw new Error('connect failed for long-user');
        },
      }).fetch,
    );
    expect(await offline.facebook.connect(false)).toEqual({
      status: 'failed',
      message: 'Network error: connect failed for ***',
    });
    const logged = JSON.stringify([failed.logError.mock.calls, offline.logError.mock.calls]);
    expect(logged).not.toMatch(/the-secret|the-code|long-user/);
    expect(offline.accounts.list()).toEqual([]);
  });

  it.each(['cancelled', 'state_mismatch', 'config_error'] as const)(
    'TC-3, TC-11, TC-12: %s makes no request',
    async (status) => {
      const { fetch, calls } = graph();
      const t = setup(fetch, { status });
      expect(await t.facebook.connect(false)).toEqual({ status });
      expect(calls).toEqual([]);
    },
  );

  it('TC-16: a failed avatar download keeps the account', async () => {
    const t = setup(graph().fetch);
    t.saveAvatar.mockRejectedValue(new Error('HTTP 500'));
    await t.facebook.connect(false);
    await t.facebook.savePages(['1']);
    expect(t.accounts.list()).toMatchObject([{ status: 'ok', avatarPath: null }]);
  });
});

describe('login pages', () => {
  it('reads the redirect only from the redirect URL', () => {
    const read = (query: string) =>
      readRedirect(`${config.redirectUrl}?${query}`, config.redirectUrl, 's1');
    expect(read('code=abc&state=s1#_=_')).toEqual({ status: 'code', code: 'abc' });
    expect(read('code=abc&state=other')).toEqual({ status: 'state_mismatch' });
    expect(read('code=abc')).toEqual({ status: 'state_mismatch' });
    expect(read('error=access_denied&state=s1')).toEqual({ status: 'cancelled' });
    const elsewhere = 'https://evil.test/connect/login_success.html?code=abc&state=s1';
    expect(readRedirect(elsewhere, config.redirectUrl, 's1')).toBeNull();
    expect(
      readRedirect(`${config.redirectUrl}.evil?code=a&state=s1`, config.redirectUrl, 's1'),
    ).toBeNull();
  });

  it('TC-11: recognizes setup errors of the Meta app', () => {
    expect(isConfigError('https://www.facebook.com/dialog', 'URL blocked: this redirect')).toBe(
      true,
    );
    expect(isConfigError('https://www.facebook.com/e?error_code=191', '')).toBe(true);
    expect(isConfigError('https://www.facebook.com/login.php', 'Log in to Facebook')).toBe(false);
  });

  it('TC-18: the Graph version comes from the settings', () => {
    const db = openDb();
    migrate(db, bundledMigrations);
    const settings = createSettingsRepository(db, () => ({ osLocale: 'en' }));
    expect(getGraphConfig(settings, endpoints).version).toBe(DEFAULT_GRAPH_VERSION);
    settings.set('facebook.graphVersion', 'v99.0');
    const saved = getGraphConfig(settings, endpoints);
    expect(dialogUrl(saved, '1', 's')).toContain('https://www.facebook.com/v99.0/dialog/oauth?');
    for (const bad of ['99', 'v1', 'v26.0/x']) {
      expect(() => settings.set('facebook.graphVersion', bad)).toThrow('Invalid value');
    }
  });

  it('test endpoints are ignored in a packaged app', () => {
    const env = { SMM_TEST_FACEBOOK: '{"graphBase":"http://127.0.0.1:1"}' };
    expect(getFacebookEndpoints(true, env).graphBase).toBe('https://graph.facebook.com');
    expect(getFacebookEndpoints(false, env).graphBase).toBe('http://127.0.0.1:1');
  });

  it('detects a finished personal login', () => {
    const cookie = (domain: string, name = 'c_user') =>
      ({ name, value: '1', domain, sameSite: 'lax' }) as const;
    expect(isLoginCookie(cookie('.facebook.com'), 'facebook.com')).toBe(true);
    expect(isLoginCookie(cookie('www.facebook.com'), 'facebook.com')).toBe(true);
    expect(isLoginCookie(cookie('.notfacebook.com'), 'facebook.com')).toBe(false);
    expect(isLoginCookie(cookie('.facebook.com', 'xs'), 'facebook.com')).toBe(false);
    expect(isUnfinishedLoginUrl('https://www.facebook.com/checkpoint/?next')).toBe(true);
    expect(isUnfinishedLoginUrl('https://www.facebook.com/two_step_verification/x')).toBe(true);
    expect(isUnfinishedLoginUrl('https://www.facebook.com/?next=/checkpoint/')).toBe(false);
  });
});
