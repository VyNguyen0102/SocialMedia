export const PROXY_TYPES = ['none', 'http', 'https', 'socks5'] as const;
export type ProxyType = (typeof PROXY_TYPES)[number];

export interface NetworkSettings {
  proxyType: ProxyType;
  proxyHost: string;
  proxyPort: number | null;
  proxyUsername: string;
  /** Empty: the app's default. */
  userAgent: string;
}

export interface NetworkInput extends NetworkSettings {
  /** null keeps the saved password. */
  password: string | null;
}

/** What the Network dialog shows. */
export interface NetworkInfo extends NetworkSettings {
  hasPassword: boolean;
}

export type NetworkField = 'host' | 'port' | 'username' | 'password' | 'userAgent';
export type NetworkError = 'host' | 'port' | 'credentials' | 'socksAuth' | 'userAgent';
export type NetworkErrors = Partial<Record<NetworkField, NetworkError>>;

export type ProxyTestResult =
  | { ok: true; ip: string }
  | { ok: false; error: 'connection'; detail: string }
  | { ok: false; error: 'timeout'; seconds: number }
  | { ok: false; error: 'auth' | 'response' };

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const USER_AGENT_MAX = 512;

export function isIp(text: string): boolean {
  if (text.includes(':')) return /^[0-9a-f:.]+$/i.test(text) && URL.canParse(`http://[${text}]/`);
  const parts = text.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) < 256);
}

function isHost(host: string): boolean {
  if (host.includes(':') || /^[\d.]+$/.test(host)) return isIp(host);
  return host.length <= 253 && host.split('.').every((label) => LABEL.test(label));
}

/** Removes what the user may type around the values and what the type does not use. */
export function normalizeNetwork(input: NetworkInput): NetworkInput {
  const userAgent = input.userAgent.trim();
  if (input.proxyType === 'none') {
    return {
      ...{ proxyType: 'none', proxyHost: '', proxyPort: null, proxyUsername: '' },
      ...{ userAgent, password: '' },
    };
  }
  return {
    ...input,
    proxyHost: input.proxyHost.trim().replace(/^\[(.*)\]$/, '$1'),
    proxyUsername: input.proxyUsername.trim(),
    userAgent,
  };
}

/** Expects normalized input. Empty: valid. */
export function validateNetwork(input: NetworkInput, hasSavedPassword: boolean): NetworkErrors {
  const errors: NetworkErrors = {};
  const { proxyType, proxyHost, proxyPort, proxyUsername, userAgent, password } = input;
  if (userAgent.length > USER_AGENT_MAX || !/^[\x20-\x7e]*$/.test(userAgent)) {
    errors.userAgent = 'userAgent';
  }
  if (!PROXY_TYPES.includes(proxyType)) errors.host = 'host';
  if (proxyType === 'none') return errors;

  if (!isHost(proxyHost)) errors.host = 'host';
  if (proxyPort === null || !Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) {
    errors.port = 'port';
  }
  const hasUsername = proxyUsername !== '';
  const hasPassword = password === null ? hasSavedPassword : password !== '';
  if (proxyType === 'socks5' && (hasUsername || hasPassword)) errors.username = 'socksAuth';
  else if (hasUsername && !hasPassword) errors.password = 'credentials';
  else if (hasPassword && !hasUsername) errors.username = 'credentials';
  return errors;
}
