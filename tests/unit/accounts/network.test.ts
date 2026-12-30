import { describe, expect, it, vi } from 'vitest';
import { createAccountNetwork, plainUserAgent } from '../../../src/main/accounts/network';
import {
  normalizeNetwork,
  validateNetwork,
  type NetworkInput,
} from '../../../src/shared/accounts/network';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();

const input = (values: Partial<NetworkInput> = {}): NetworkInput => ({
  ...{ proxyType: 'http', proxyHost: '10.0.0.1', proxyPort: 8080, proxyUsername: '' },
  ...{ userAgent: '', password: null, ...values },
});

function setup() {
  const db = openDb();
  const { accounts } = setupPosts(db);
  const account = accounts.create({ platform: 'facebook', type: 'personal', name: 'A' });
  const saved = new Map<string, string>();
  const steps: string[] = [];
  const page = {
    id: 7,
    setUserAgent: vi.fn(),
    setWebRTCIPHandlingPolicy: vi.fn(),
    on: vi.fn(),
  };
  let currentUserAgent =
    'Mozilla/5.0 (X) AppleWebKit/1 (KHTML, like Gecko) app/1 Chrome/9 Electron/4 Safari/1';
  const accountSession = {
    setProxy: async (config: unknown) => {
      await Promise.resolve();
      steps.push(JSON.stringify(config));
    },
    closeAllConnections: async () => void steps.push('close'),
    getUserAgent: () => currentUserAgent,
    setUserAgent: (agent: string) => {
      currentUserAgent = agent;
      steps.push(agent);
    },
    enableNetworkEmulation: () => undefined,
  };
  const network = createAccountNetwork({
    accounts,
    secrets: {
      getSecret: (_type, _id, name) => saved.get(name) ?? null,
      hasSecret: (_type, _id, name) => saved.has(name),
      setSecret: (_type, _id, name, value) => void saved.set(name, value),
      deleteSecret: (_type, _id, name) => saved.delete(name),
    },
    transaction: (run) => db.transaction(run)(),
    getSession: () => accountSession,
    getContents: () => [page],
    reloadTabs: () => void steps.push('reload'),
    testProxy: vi.fn(),
    onProblemsChanged: () => undefined,
    log: { warn: vi.fn(), error: vi.fn() },
  });
  const answer = (isProxy = true, host = '10.0.0.1', port = 8080) => {
    const callback = vi.fn();
    const handled = network.answer(account.id, page, { isProxy, host, port }, callback);
    return { handled, calls: callback.mock.calls };
  };
  const loaded = (url: string, status: number) =>
    page.on.mock.calls.forEach(([, listener]) => listener({}, url, status));
  return { accounts, account, saved, steps, page, network, answer, loaded };
}

describe('network settings', () => {
  it.each([
    [{ proxyHost: 'abc def' }, { host: 'host' }],
    [{ proxyHost: '999.1.1.1' }, { host: 'host' }],
    [{ proxyHost: '[::1]' }, {}],
    [{ proxyHost: 'proxy.example' }, {}],
    [{ proxyPort: 99999 }, { port: 'port' }],
    [{ proxyPort: null }, { port: 'port' }],
    [{ proxyUsername: 'u' }, { password: 'credentials' }],
    [{ password: 'p' }, { username: 'credentials' }],
    [{ proxyType: 'socks5', proxyUsername: 'u', password: 'p' }, { username: 'socksAuth' }],
    [{ userAgent: 'a\nb' }, { userAgent: 'userAgent' }],
    [{ proxyType: 'none', proxyHost: 'abc def' }, {}],
  ] as const)('AC-9: checks %j', (values, errors) => {
    expect(validateNetwork(normalizeNetwork(input(values)), false)).toEqual(errors);
  });

  it('AC-9: saves nothing if a value is wrong', async () => {
    const t = setup();
    await expect(
      t.network.save(t.account.id, input({ proxyPort: 0, proxyUsername: 'u', password: 'p' })),
    ).rejects.toMatchObject({ code: 'INVALID_NETWORK' });
    expect(t.accounts.getNetwork(t.account.id).proxyType).toBe('none');
    expect([t.saved.size, t.steps.length]).toEqual([0, 0]);
  });

  it('AC-1, AC-5: applies the settings before the tab loads again', async () => {
    const t = setup();
    await t.network.save(
      t.account.id,
      input({ proxyType: 'socks5', proxyHost: '::1', userAgent: 'UA/1' }),
    );
    expect(t.steps).toEqual([
      '{"mode":"fixed_servers","proxyRules":"socks5://[::1]:8080"}',
      ...['UA/1', 'close', 'reload'],
    ]);
    expect(t.page.setWebRTCIPHandlingPolicy).toHaveBeenLastCalledWith('disable_non_proxied_udp');
    t.steps.length = 0;
    await t.network.save(t.account.id, input({ proxyType: 'none' }));
    expect(t.steps[0]).toBe('{"mode":"direct"}');
    expect(t.page.setWebRTCIPHandlingPolicy).toHaveBeenLastCalledWith('default');
  });

  it('AC-3: gives the saved login once until a page loads', async () => {
    const t = setup();
    await t.network.save(t.account.id, input({ proxyUsername: 'u', password: 'p' }));
    t.network.watch(t.account.id, t.page);
    expect(t.answer(false)).toEqual({ handled: false, calls: [] });
    expect(t.answer().calls).toEqual([['u', 'p']]);
    expect(t.answer().calls).toEqual([[]]);
    expect(t.network.hasProblem(t.account.id)).toBe(true);
    t.loaded('http://a.test/', 407);
    t.loaded('data:text/html,x', 200);
    expect(t.answer().calls).toEqual([[]]);
    t.loaded('http://a.test/', 200);
    expect(t.network.hasProblem(t.account.id)).toBe(false);
    expect(t.answer().calls).toEqual([['u', 'p']]);
    t.saved.clear();
    t.loaded('http://a.test/', 200);
    expect(t.answer().calls).toEqual([[]]);
  });

  it('refuses proxy credentials for a different host or port and restores default UA when cleared', async () => {
    const t = setup();
    await t.network.save(
      t.account.id,
      input({ proxyUsername: 'u', password: 'p', userAgent: 'Custom/1.0' }),
    );
    expect(t.answer(true, 'other.proxy', 8080).calls).toEqual([[]]);
    expect(t.answer(true, '10.0.0.1', 9999).calls).toEqual([[]]);
    expect(t.answer(true, '10.0.0.1', 8080).calls).toEqual([['u', 'p']]);

    t.steps.length = 0;
    await t.network.save(t.account.id, input({ proxyUsername: 'u', userAgent: '' }));
    expect(t.steps).toContain(
      'Mozilla/5.0 (X) AppleWebKit/1 (KHTML, like Gecko) Chrome/9 Safari/1',
    );
  });

  it.each([
    ['Proxy.Example.com', 'proxy.example.com'],
    ['0:0:0:0:0:0:0:1', '[::1]'],
  ])('logs in to %s, which Electron calls %s', async (proxyHost, reported) => {
    const t = setup();
    await t.network.save(t.account.id, input({ proxyHost, proxyUsername: 'u', password: 'p' }));
    expect(t.answer(true, reported, 8080).calls).toEqual([['u', 'p']]);
  });

  it('keeps the saved password, and drops it without a username', async () => {
    const t = setup();
    await t.network.save(t.account.id, input({ proxyUsername: 'u', password: 'p' }));
    await t.network.save(t.account.id, input({ proxyUsername: 'v' }));
    expect(t.network.get(t.account.id)).toMatchObject({ proxyUsername: 'v', hasPassword: true });
    await t.network.save(t.account.id, input({ password: '' }));
    expect(t.saved.size).toBe(0);
  });

  it('AC-8: the default user agent names only Chrome', () => {
    const agent =
      'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) social-media/0.1.0 Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36';
    expect(plainUserAgent(agent)).toBe(
      'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
    );
  });
});
