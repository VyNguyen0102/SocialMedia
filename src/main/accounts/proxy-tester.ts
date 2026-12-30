import { net, session } from 'electron';
import { isIp, type NetworkSettings, type ProxyTestResult } from '../../shared/accounts/network';
import { proxyConfig } from './network';

export interface ProxyCredentials {
  username: string;
  password: string;
}

export interface ProxyTesterOptions {
  /** Answers with {"ip": "…"}. */
  echoUrl: string;
  timeoutMs: number;
}

const MAX_BODY = 10_000;

function readIp(body: string): string | null {
  try {
    const { ip } = JSON.parse(body) as { ip?: unknown };
    return typeof ip === 'string' && isIp(ip) ? ip : null;
  } catch {
    return null;
  }
}

/** Asks a website for the address it sees, in a session that no account uses. */
export function createProxyTester({ echoUrl, timeoutMs }: ProxyTesterOptions) {
  let queue: Promise<unknown> = Promise.resolve();

  const runTest = async (
    settings: NetworkSettings,
    credentials: ProxyCredentials | null,
  ): Promise<ProxyTestResult> => {
    const own = session.fromPartition('proxy-test', { cache: false });
    await own.setProxy(proxyConfig(settings));
    const request = net.request({ url: echoUrl, session: own });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<ProxyTestResult>((resolve) => {
        timer = setTimeout(
          () => resolve({ ok: false, error: 'timeout', seconds: Math.round(timeoutMs / 1000) }),
          timeoutMs,
        );
        let answered = false;
        request.on('login', ({ isProxy }, callback) => {
          if (isProxy && credentials && !answered) {
            answered = true;
            callback(credentials.username, credentials.password);
            return;
          }
          callback();
          if (isProxy) resolve({ ok: false, error: 'auth' });
        });
        request.on('error', ({ message }) =>
          resolve({ ok: false, error: 'connection', detail: message.replace(/^net::/, '') }),
        );
        request.on('response', (response) => {
          if (response.statusCode === 407) return resolve({ ok: false, error: 'auth' });
          let body = '';
          response.on('data', (chunk) => {
            if (body.length < MAX_BODY) body += chunk.toString();
          });
          response.on('error', ({ message }) =>
            resolve({ ok: false, error: 'connection', detail: message.replace(/^net::/, '') }),
          );
          response.on('aborted', () =>
            resolve({ ok: false, error: 'connection', detail: 'ERR_ABORTED' }),
          );
          response.on('end', () => {
            const ip = readIp(body);
            resolve(ip === null ? { ok: false, error: 'response' } : { ok: true, ip });
          });
        });
        request.end();
      });
    } finally {
      clearTimeout(timer);
      request.abort();
      await own.closeAllConnections();
      // Otherwise the next test would pass with this login instead of its own.
      await own.clearAuthCache();
      await own.clearStorageData();
    }
  };

  return (
    settings: NetworkSettings,
    credentials: ProxyCredentials | null,
  ): Promise<ProxyTestResult> => {
    const next = queue.then(() => runTest(settings, credentials));
    queue = next.catch(() => undefined);
    return next;
  };
}
