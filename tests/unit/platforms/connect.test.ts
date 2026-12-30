import { describe, expect, it, vi } from 'vitest';
import { createAccountsRepository } from '../../../src/main/accounts/repository';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createFacebookConnect } from '../../../src/main/facebook/connect';
import { createGraphClient, type Fetch } from '../../../src/main/facebook/graph-client';
import { createThreadsClient } from '../../../src/main/threads/client';
import { createThreadsConnect } from '../../../src/main/threads/connect';
import { useTempDb } from '../helpers/temp-db';

vi.mock('electron', () => ({}));
const { openDb } = useTempDb();
const DAY = 24 * 60 * 60_000;

function setup(answers: Record<string, unknown>) {
  const db = openDb();
  migrate(db, bundledMigrations);
  const accounts = createAccountsRepository(() => db);
  const tokens = new Map<string, string>();
  const setSecret = vi.fn((_type: string, id: string, _name: string, value: string) => {
    tokens.set(id, value);
  });
  const calls: string[] = [];
  const fetch: Fetch = (address) => {
    const path = new URL(address).pathname.slice(1);
    calls.push(path);
    const answer = answers[path];
    if (answer === undefined) return Promise.reject(new Error('offline'));
    return Promise.resolve(new Response(JSON.stringify(answer)));
  };
  const login = () => Promise.resolve({ status: 'code', code: 'the-code' } as const);
  const saveAvatar = () => Promise.resolve('avatars/x.jpg');
  const shared = { accounts, secrets: { setSecret }, login, saveAvatar, logError: () => undefined };
  const transaction = <T>(run: () => T): T => run();
  const threads = createThreadsConnect({
    ...{ ...shared, transaction },
    getToken: ({ id }) => tokens.get(id) ?? null,
    client: createThreadsClient(
      { authorizeUrl: 'https://t.test', apiBase: 'https://g.test' },
      fetch,
    ),
    getApp: () => ({ appId: '1', appSecret: 'the-secret', redirectUri: 'https://r.test/x' }),
  });
  const facebook = createFacebookConnect({
    ...{ ...shared, transaction },
    getCredentials: () => ({ appId: '1', appSecret: 's' }),
    createClient: () =>
      createGraphClient(
        { graphBase: 'https://g.test', version: 'v1', redirectUrl: 'https://r.test' } as never,
        fetch,
      ),
  });
  return { accounts, threads, facebook, tokens, setSecret, calls };
}

it('SOC-37 AC-1: finds the Instagram accounts linked to pages', async () => {
  const linked = { id: '178', username: 'quan.ca.phe', profile_picture_url: 'https://p.test/1' };
  const t = setup({
    'v1/oauth/access_token': { access_token: 'user' },
    'v1/me/permissions': { data: [] },
    'v1/me/accounts': {
      data: [
        { id: '1', name: 'Page', access_token: 'page-1', instagram_business_account: linked },
        { id: '2', name: 'Other', access_token: 'page-2' },
      ],
    },
  });
  const result = await t.facebook.connect(false, 'instagram');
  expect(result).toMatchObject({ status: 'pages', pages: [{ id: '178', name: 'quan.ca.phe' }] });
  expect('missingScopes' in result && result.missingScopes).toContain('instagram_content_publish');
  expect(await t.facebook.savePages(['178'])).toBe(1);
  const [account] = t.accounts.list();
  expect(account).toMatchObject({ platform: 'instagram', type: 'business', authMode: 'api' });
  expect(t.setSecret.mock.calls).toEqual([['account', account?.id, 'ig.user.178', 'page-1']]);
});

describe('Threads', () => {
  const answers = {
    'oauth/access_token': { access_token: 'short', user_id: 9 },
    access_token: { access_token: 'long', expires_in: 60 * 24 * 60 * 60 },
    'v1.0/me': { id: '9007199254740993', username: 'lan' },
  };

  it('AC-1: connects, and reconnects only the same account', async () => {
    const t = setup(answers);
    expect(await t.threads.connect(null, false)).toEqual({ status: 'connected' });
    const [account] = t.accounts.list();
    if (!account) throw new Error('no account');
    expect(account).toMatchObject({
      ...{ platform: 'threads', type: 'profile', externalId: '9007199254740993', name: 'lan' },
    });
    expect(t.tokens.get(account.id)).toBe('long');
    const expiry = Date.parse(t.accounts.getTokenExpiry(account.id) ?? '');
    expect(Math.abs(expiry - Date.now() - 60 * DAY)).toBeLessThan(10_000);
    const other = t.accounts.create({
      ...{ platform: 'threads', type: 'profile', name: 'B', externalId: '5' },
    });
    expect(await t.threads.connect(other.id, false)).toEqual({ status: 'other_account' });
    expect(t.tokens.has(other.id)).toBe(false);
  });

  it('AC-2: renews a token only in its last 7 days', async () => {
    const refreshed = { access_token: 'newer', expires_in: 60 * 24 * 60 * 60 };
    const t = setup({ ...answers, refresh_access_token: refreshed });
    await t.threads.connect(null, false);
    const [account] = t.accounts.list();
    if (!account) throw new Error('no account');
    expect(await t.threads.renewToken(account, 'long')).toBe('long');
    t.accounts.setTokenExpiry(account.id, new Date(Date.now() + 6 * DAY).toISOString());
    expect(await t.threads.renewToken(account, 'long')).toBe('newer');
    expect(t.tokens.get(account.id)).toBe('newer');
    expect(Date.parse(t.accounts.getTokenExpiry(account.id) ?? '')).toBeGreaterThan(
      Date.now() + 59 * DAY,
    );
  });

  it('AC-2: a refused renewal means a new login, no network does not', async () => {
    const error = { message: 'Bad long', code: 1 };
    for (const [answer, code] of [
      [{ refresh_access_token: { error } }, 190],
      [{}, undefined],
    ] as const) {
      const t = setup({ ...answers, ...answer });
      await t.threads.connect(null, false);
      const [account] = t.accounts.list();
      if (!account) throw new Error('no account');
      t.accounts.setTokenExpiry(account.id, new Date().toISOString());
      await expect(t.threads.renewToken(account, 'long')).rejects.toMatchObject({ code });
    }
  });
});
