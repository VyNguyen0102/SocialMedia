import {
  normalizeNetwork,
  validateNetwork,
  type NetworkInfo,
  type NetworkInput,
  type NetworkSettings,
  type ProxyTestResult,
} from '../../shared/accounts/network';
import type { Account } from '../../shared/accounts/types';
import { CodedError } from '../ipc/result';
import type { SecretStore } from '../secrets/store';
import type { ProxyCredentials } from './proxy-tester';
import type { AccountsRepository } from './repository';

type ProxyConfig = { mode: 'direct' } | { mode: 'fixed_servers'; proxyRules: string };

/** The parts of Electron's Session that hold the network settings. */
export interface NetworkSession {
  setProxy(config: ProxyConfig): Promise<void>;
  closeAllConnections(): Promise<void>;
  getUserAgent(): string;
  setUserAgent(userAgent: string): void;
  enableNetworkEmulation(options: { offline: boolean }): void;
}

/** The parts of a page's WebContents that hold the network settings. */
export interface NetworkContents {
  id: number;
  setUserAgent(userAgent: string): void;
  setWebRTCIPHandlingPolicy(policy: 'default' | 'disable_non_proxied_udp'): void;
  on(
    event: 'did-navigate',
    listener: (event: unknown, url: string, httpResponseCode: number) => void,
  ): unknown;
  once?(event: 'destroyed', listener: () => void): unknown;
}

export interface ProxyChallenge {
  isProxy: boolean;
  host: string;
  port: number;
}

export interface AccountNetworkDeps {
  accounts: AccountsRepository;
  secrets: Pick<SecretStore, 'getSecret' | 'hasSecret' | 'setSecret' | 'deleteSecret'>;
  transaction: (run: () => void) => void;
  getSession: (partition: string) => NetworkSession;
  /** The open pages of an account. */
  getContents: (accountId: string) => NetworkContents[];
  /** Runs after new settings are in use. */
  reloadTabs: (accountId: string) => void;
  testProxy: (
    settings: NetworkSettings,
    credentials: ProxyCredentials | null,
  ) => Promise<ProxyTestResult>;
  /** The list of accounts whose proxy refused the login changed. */
  onProblemsChanged: () => void;
  log: Pick<Console, 'warn' | 'error'>;
}

export interface AccountNetwork {
  /** Must end before a page of the account loads. */
  apply(account: Account): Promise<void>;
  applyAll(): Promise<void>;
  get(accountId: string): NetworkInfo;
  save(accountId: string, input: NetworkInput): Promise<void>;
  test(accountId: string, input: NetworkInput): Promise<ProxyTestResult>;
  /** Call for every new page of an account. */
  watch(accountId: string, contents: NetworkContents): void;
  /** Answers a proxy that asks for a login. Returns whether it was handled here. */
  answer(
    accountId: string,
    contents: Pick<NetworkContents, 'id'>,
    challenge: ProxyChallenge,
    callback: (username?: string, password?: string) => void,
  ): boolean;
  hasProblem(accountId: string): boolean;
}

const HTTP_PROXY_AUTH_REQUIRED = 407;

export function proxyPasswordName(accountId: string): string {
  return `proxy.${accountId}`;
}

/** One spelling per host: Electron reports lower case, and IPv6 in brackets. */
function hostKey(host: string): string {
  const url = `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}`;
  return URL.canParse(url) ? new URL(url).hostname : host.toLowerCase();
}

export function proxyConfig({ proxyType, proxyHost, proxyPort }: NetworkSettings): ProxyConfig {
  if (proxyType === 'none') return { mode: 'direct' };
  const host = proxyHost.includes(':') ? `[${proxyHost}]` : proxyHost;
  // Without "direct://" a dead proxy stops the traffic instead of exposing it.
  return { mode: 'fixed_servers', proxyRules: `${proxyType}://${host}:${String(proxyPort)}` };
}

/** Electron's user agent without the tokens of Electron and of this app. */
export function plainUserAgent(userAgent: string): string {
  return userAgent.replace(/(like Gecko\)).*?( Chrome\/\S+).*?( Safari\/\S+).*$/, '$1$2$3');
}

export function createAccountNetwork(deps: AccountNetworkDeps): AccountNetwork {
  const { accounts, secrets, transaction, getSession, getContents, log } = deps;
  const proxied = new Set<string>();
  const problems = new Set<string>();
  /** Challenges that got the saved login since the last page that loaded. */
  const answered = new Map<number, Set<string>>();
  /** Original Electron UA per session before any custom override. */
  const defaultUserAgents = new WeakMap<NetworkSession, string>();

  const policyOf = (accountId: string): 'default' | 'disable_non_proxied_udp' =>
    proxied.has(accountId) ? 'disable_non_proxied_udp' : 'default';

  const setProblem = (accountId: string, problem: boolean): void => {
    if (problems.has(accountId) === problem) return;
    if (problem) problems.add(accountId);
    else problems.delete(accountId);
    deps.onProblemsChanged();
  };

  const readPassword = (accountId: string): string | null => {
    try {
      return secrets.getSecret('account', accountId, proxyPasswordName(accountId));
    } catch (err) {
      log.warn(`Could not read a proxy password: ${String(err)}`);
      return null;
    }
  };
  const hasPassword = (accountId: string): boolean =>
    secrets.hasSecret('account', accountId, proxyPasswordName(accountId));

  /** Returns the input as it is saved. */
  const check = (accountId: string, input: NetworkInput): NetworkInput => {
    const settings = normalizeNetwork(input);
    if (Object.keys(validateNetwork(settings, hasPassword(accountId))).length > 0) {
      throw new CodedError('INVALID_NETWORK', 'Invalid network settings');
    }
    return settings;
  };

  const apply = async ({ id, name, partition }: Account): Promise<void> => {
    if (partition === null) return;
    const settings = accounts.getNetwork(id);
    const target = getSession(partition);
    if (settings.proxyType === 'none') proxied.delete(id);
    else proxied.add(id);
    try {
      await target.setProxy(proxyConfig(settings));
      target.enableNetworkEmulation({ offline: false });
    } catch (err) {
      // Better no connection than one that shows the real address.
      target.enableNetworkEmulation({ offline: true });
      log.error(`Could not set the proxy of ${name}: ${String(err)}`);
    }
    let baseUserAgent = defaultUserAgents.get(target);
    if (baseUserAgent === undefined) {
      baseUserAgent = target.getUserAgent();
      defaultUserAgents.set(target, baseUserAgent);
    }
    const userAgent = settings.userAgent || plainUserAgent(baseUserAgent);
    target.setUserAgent(userAgent);
    for (const contents of getContents(id)) {
      contents.setUserAgent(userAgent);
      contents.setWebRTCIPHandlingPolicy(policyOf(id));
    }
  };

  return {
    apply,
    async applyAll() {
      await Promise.all(accounts.list().map(apply));
    },

    get: (accountId) => ({
      ...accounts.getNetwork(accountId),
      hasPassword: hasPassword(accountId),
    }),

    async save(accountId, input) {
      const account = accounts.get(accountId);
      const { password, ...settings } = check(accountId, input);
      transaction(() => {
        accounts.setNetwork(accountId, settings);
        const name = proxyPasswordName(accountId);
        if (password === '') secrets.deleteSecret('account', accountId, name);
        else if (password !== null) secrets.setSecret('account', accountId, name, password);
      });
      await apply(account);
      if (account.partition !== null) await getSession(account.partition).closeAllConnections();
      for (const { id } of getContents(accountId)) answered.delete(id);
      setProblem(accountId, false);
      deps.reloadTabs(accountId);
    },

    async test(accountId, input) {
      const { password, ...settings } = check(accountId, input);
      const secret = password ?? readPassword(accountId);
      const username = settings.proxyUsername;
      return deps.testProxy(settings, username && secret ? { username, password: secret } : null);
    },

    watch(accountId, contents) {
      contents.setWebRTCIPHandlingPolicy(policyOf(accountId));
      contents.once?.('destroyed', () => answered.delete(contents.id));
      contents.on('did-navigate', (_event, url, status) => {
        // The app's own error page is a data: URL.
        if (!/^https?:/.test(url) || status === HTTP_PROXY_AUTH_REQUIRED) return;
        answered.delete(contents.id);
        setProblem(accountId, false);
      });
    },

    answer(accountId, { id }, { isProxy, host, port }, callback) {
      if (!isProxy) return false;
      let settings: NetworkSettings;
      try {
        settings = accounts.getNetwork(accountId);
      } catch {
        callback();
        return true;
      }
      if (
        settings.proxyType === 'none' ||
        hostKey(host) !== hostKey(settings.proxyHost) ||
        port !== settings.proxyPort
      ) {
        callback();
        return true;
      }
      const key = `${host}:${String(port)}`;
      const seen = answered.get(id) ?? new Set<string>();
      const password = seen.has(key) ? null : readPassword(accountId);
      if (settings.proxyUsername !== '' && password !== null) {
        answered.set(id, seen.add(key));
        callback(settings.proxyUsername, password);
      } else {
        callback();
        log.warn(`The proxy of ${accounts.get(accountId).name} refused the login`);
        setProblem(accountId, true);
      }
      return true;
    },

    hasProblem: (accountId) => problems.has(accountId),
  };
}
