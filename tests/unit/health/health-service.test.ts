import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHealthService } from '../../../src/main/accounts/health';
import { createAccountsRepository } from '../../../src/main/accounts/repository';
import { createSites } from '../../../src/main/accounts/sites';
import { monitorSession } from '../../../src/main/accounts/session-monitor';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createFacebookConnect } from '../../../src/main/facebook/connect';
import { createGraphClient, GraphError, type Fetch } from '../../../src/main/facebook/graph-client';
import type { AccountStatus } from '../../../src/shared/accounts/types';
import { needsAttention } from '../../../src/shared/accounts/types';
import { useTempDb } from '../helpers/temp-db';

vi.mock('electron', () => ({}));
afterEach(() => void vi.useRealTimers());

const { openDb } = useTempDb();
const { facebook } = createSites({
  loginUrl: 'https://www.facebook.com/',
  cookieDomain: 'facebook.com',
});
const T0 = '2026-01-01T00:00:00.000Z';

function setup() {
  const db = openDb();
  migrate(db, bundledMigrations);
  const accounts = createAccountsRepository(() => db);
  /** Partitions with a login cookie. */
  const cookies = new Set<string | null>();
  const tokens = new Map<string, string>();
  const checkPage = vi.fn<(id: string, token: string) => Promise<void>>(() => Promise.resolve());
  const onChanged = vi.fn();
  const health = createHealthService({
    accounts,
    getPageToken: ({ id }) => tokens.get(id) ?? null,
    checkPage,
    getLoginUser: (partition) => Promise.resolve(cookies.has(partition) ? '1000' : null),
    onChanged,
  });
  const page = (externalId: string, status: AccountStatus = 'ok') => {
    const account = accounts.create({
      ...{ platform: 'facebook', type: 'fanpage', name: `Page ${externalId}` },
      ...{ externalId, status },
    });
    tokens.set(account.id, `token-${externalId}`);
    return account;
  };
  const profile = (status: AccountStatus, loggedIn: boolean) => {
    const account = accounts.create({ platform: 'facebook', type: 'personal', name: 'P', status });
    if (loggedIn) cookies.add(account.partition);
    return account;
  };
  const statuses = () => accounts.list().map((account) => account.status);
  return { accounts, tokens, cookies, checkPage, onChanged, health, page, profile, statuses };
}

describe('fanpages', () => {
  it('TC-1: Graph 190 sets token_expired from any status', async () => {
    const t = setup();
    t.page('1', 'ok');
    t.page('2', 'unknown');
    t.checkPage.mockRejectedValue(new GraphError('expired', 190));
    await t.health.checkNow();
    for (const account of t.accounts.list()) {
      expect(account).toMatchObject({
        status: 'token_expired',
        lastCheckError: 'TOKEN_EXPIRED',
        lastCheckFailedAt: null,
      });
      expect(needsAttention(account)).toBe(true);
    }
  });

  it('TC-10: Graph 10, 200, 100 set token_expired with reason', async () => {
    const t = setup();
    for (const code of ['10', '200', '100']) t.page(code);
    t.checkPage.mockImplementation((id) => Promise.reject(new GraphError('x', Number(id))));
    await t.health.checkNow();
    expect(t.statuses()).toEqual(['token_expired', 'token_expired', 'token_expired']);
    expect(t.accounts.list().map((account) => account.lastCheckError)).toEqual([
      'PERMISSION_REVOKED',
      'PERMISSION_REVOKED',
      'PAGE_UNAVAILABLE',
    ]);
  });

  it('a page without a readable token needs a new login', async () => {
    const t = setup();
    t.page('1');
    t.tokens.clear();
    await t.health.checkNow();
    expect(t.statuses()).toEqual(['token_expired']);
    expect(t.checkPage).not.toHaveBeenCalled();
  });

  const graphError = (code: number, status = 400) =>
    Promise.resolve(new Response(JSON.stringify({ error: { message: 'x', code } }), { status }));
  it.each<[string, Fetch]>([
    ['refused', () => Promise.reject(new Error('ECONNREFUSED'))],
    ['HTTP 503', () => Promise.resolve(new Response('busy', { status: 503 }))],
    ['HTTP 500 with a code', () => graphError(190, 500)],
    ...[4, 17, 32, 613].map((code): [string, Fetch] => [`code ${code}`, () => graphError(code)]),
  ])('TC-4: %s keeps the status and adds a note', async (_name, fetch) => {
    const t = setup();
    const { id } = t.page('1');
    vi.useFakeTimers({ now: new Date(T0), toFake: ['Date'] });
    t.accounts.recordCheck(id, 'ok', null);
    vi.setSystemTime('2026-01-02T00:00:00.000Z');
    const client = createGraphClient(
      { graphBase: 'https://g.test', version: 'v1' } as never,
      fetch,
    );
    t.checkPage.mockImplementation((pageId, token) => client.checkPage(pageId, token));
    await t.health.checkNow();
    const account = t.accounts.get(id);
    expect(account).toMatchObject({
      status: 'ok',
      lastCheckedAt: T0,
      lastCheckFailedAt: '2026-01-02T00:00:00.000Z',
    });
    expect(account.lastCheckError).toBeTruthy();
  });

  it('TC-4: a request is given up after 15 s', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetch: Fetch = () => Promise.resolve(new Response('{"id":"1"}'));
    const client = createGraphClient(
      { graphBase: 'https://g.test', version: 'v1' } as never,
      fetch,
    );
    await client.checkPage('1', 't');
    expect(timeout).toHaveBeenCalledWith(15_000);
    timeout.mockRestore();
  });

  it('TC-12: a failure note is cleared on success', async () => {
    const t = setup();
    const { id } = t.page('1');
    t.accounts.recordCheckFailure(id, 'offline');
    vi.useFakeTimers({ now: new Date(T0), toFake: ['Date'] });
    await t.health.checkNow();
    expect(t.accounts.get(id)).toMatchObject({
      lastCheckedAt: T0,
      lastCheckError: null,
      lastCheckFailedAt: null,
    });
  });

  it('an answer about a replaced token is ignored', async () => {
    const t = setup();
    const { id } = t.page('1');
    t.checkPage.mockImplementation(() => {
      t.tokens.set(id, 'new-token');
      return Promise.reject(new GraphError('expired', 190));
    });
    await t.health.checkNow();
    expect(t.statuses()).toEqual(['ok']);
  });

  it('TC-14: Reconnect updates the existing row', async () => {
    const t = setup();
    const { id } = t.page('111', 'token_expired');
    t.accounts.recordCheckFailure(id, 'offline');
    let pages = ['111', '222'];
    const setSecret = vi.fn();
    const facebook = createFacebookConnect({
      accounts: t.accounts,
      secrets: { setSecret },
      getCredentials: () => ({ appId: '1', appSecret: 's' }),
      createClient: () => ({
        exchangeCode: () => Promise.resolve('user'),
        missingScopes: () => Promise.resolve([]),
        listPages: () =>
          Promise.resolve(
            pages.map((p) => ({ id: p, name: p, token: `new-${p}`, pictureUrl: null })),
          ),
        checkPage: t.checkPage,
      }),
      login: () => Promise.resolve({ status: 'code', code: 'c' }),
      transaction: (run) => run(),
      saveAvatar: () => Promise.reject(new Error('not used')),
    });
    expect(await facebook.reconnect(id, false)).toEqual({ status: 'reconnected' });
    expect(setSecret.mock.calls).toEqual([['account', id, 'fb.page.111', 'new-111']]);
    expect(t.accounts.list()).toMatchObject([
      { id, status: 'ok', lastCheckError: null, lastCheckFailedAt: null },
    ]);

    t.accounts.setStatus(id, 'token_expired');
    pages = ['222'];
    expect(await facebook.reconnect(id, false)).toEqual({ status: 'page_not_found' });
    expect(t.statuses()).toEqual(['token_expired']);
  });
});

describe('personal profiles', () => {
  it('TC-2: the cookie decides between logged_out and ok', async () => {
    const t = setup();
    t.profile('ok', false);
    t.profile('unknown', false);
    t.profile('checkpoint', false);
    t.profile('logged_out', true);
    t.profile('unknown', true);
    await t.health.checkNow();
    expect(t.statuses()).toEqual(['logged_out', 'logged_out', 'logged_out', 'ok', 'ok']);
  });

  function monitored(t: ReturnType<typeof setup>, accountId: string) {
    const contents = new EventEmitter();
    Object.assign(contents, { session: { storagePath: `/data/Partitions/acct-${accountId}` } });
    monitorSession(contents as never, () => facebook, t.health);
    return contents;
  }

  it('TC-3: checkpoints are found on all kinds of navigation, on Facebook only', () => {
    const t = setup();
    const { id } = t.profile('ok', true);
    const contents = monitored(t, id);
    const seen: string[] = [];
    const go = (event: string, url: string) => {
      if (event === 'did-redirect-navigation') contents.emit(event, { url, isMainFrame: true });
      else contents.emit(event, {}, url, true);
      seen.push(t.accounts.get(id).status);
      t.accounts.setStatus(id, 'ok');
    };
    go('did-navigate', 'https://www.facebook.com/checkpoint/123');
    go('did-redirect-navigation', 'https://m.facebook.com/checkpoint/abc');
    go('did-navigate-in-page', 'https://www.facebook.com/checkpoint/x');
    go('did-navigate', 'https://example.com/checkpoint/1');
    go('did-navigate', 'https://notfacebook.com/checkpoint/1');
    expect(seen).toEqual(['checkpoint', 'checkpoint', 'checkpoint', 'ok', 'ok']);

    const other = new EventEmitter();
    Object.assign(other, { session: { storagePath: '/data/Partitions/fb-oauth' } });
    monitorSession(other as never, () => facebook, t.health);
    expect(other.eventNames()).toEqual([]);
  });

  it('TC-11: only the session or the user ends a checkpoint', async () => {
    const t = setup();
    const account = t.profile('checkpoint', true);
    const contents = monitored(t, account.id);
    await t.health.checkNow();
    expect(t.statuses()).toEqual(['checkpoint']);
    const go = async (url: string) => {
      contents.emit('did-navigate', {}, url);
      await new Promise(setImmediate);
      return t.accounts.get(account.id).status;
    };
    expect(await go('https://www.facebook.com/checkpoint/2')).toBe('checkpoint');
    expect(await go('https://www.facebook.com/two_step_verification/x')).toBe('checkpoint');
    expect(await go('https://example.com/')).toBe('checkpoint');
    expect(await go('https://www.facebook.com/')).toBe('ok');

    t.accounts.setStatus(account.id, 'checkpoint');
    t.cookies.clear();
    expect(await go('https://www.facebook.com/')).toBe('logged_out');
  });

  it('TC-15: a closed window checks only that account', async () => {
    const t = setup();
    const first = t.profile('logged_out', true);
    t.profile('logged_out', true);
    await t.health.checkAccount(first.id);
    await t.health.checkAccount('deleted');
    expect(t.statuses()).toEqual(['ok', 'logged_out']);
  });
});

describe('schedule', () => {
  it('TC-5: checks at the start, every 6 hours and on request', async () => {
    vi.useFakeTimers();
    const t = setup();
    t.page('1');
    t.page('2');
    t.health.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.checkPage).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
    expect(t.checkPage).toHaveBeenCalledTimes(4);
    await t.health.checkNow();
    expect(t.checkPage).toHaveBeenCalledTimes(6);
    t.health.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('TC-13: runs never overlap and use 5 requests at a time', async () => {
    const t = setup();
    for (let i = 0; i < 12; i++) t.page(String(i));
    const waiting: (() => void)[] = [];
    let most = 0;
    t.checkPage.mockImplementation(
      () =>
        new Promise((resolve) => {
          waiting.push(resolve);
          most = Math.max(most, waiting.length);
        }),
    );
    const run = t.health.checkNow();
    expect(t.health.checkNow()).toBe(run);
    expect(t.health.isRunning()).toBe(true);
    while (waiting.length > 0) {
      waiting.shift()?.();
      await new Promise(setImmediate);
    }
    await run;
    expect(most).toBe(5);
    expect(t.checkPage).toHaveBeenCalledTimes(12);
    expect(t.health.isRunning()).toBe(false);
  });
});
