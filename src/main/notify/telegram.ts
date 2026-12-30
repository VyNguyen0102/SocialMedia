import type { MainI18n } from '../i18n';
import { CodedError } from '../ipc/result';
import type { SettingsRepository } from '../settings/repository';

export interface TelegramNotifier {
  /** Returns Telegram's error text, or '' if the message was sent. */
  sendTest(): Promise<string>;
  postDue(target: { accountName: string; scheduledAt: string | null }, text: string): void;
  postFailed(target: { accountName: string }, error: string): void;
}

export interface TelegramDeps {
  settings: Pick<SettingsRepository, 'get'>;
  getToken: () => string | null;
  i18n: Pick<MainI18n, 't' | 'getLanguage'>;
  fetch: (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
  ) => Promise<Response>;
  baseUrl?: string;
  warn?: (message: string) => void;
}

const RETRY_MS = 30_000;
const TIMEOUT_MS = 15_000;
const TEXT_LENGTH = 200;

/** Sends reminders through the user's own Telegram bot. It never reads messages. */
export function createTelegramNotifier({
  settings,
  getToken,
  i18n,
  fetch,
  baseUrl = 'https://api.telegram.org',
  warn = console.warn,
}: TelegramDeps): TelegramNotifier {
  const send = async (text: string): Promise<string> => {
    const token = getToken();
    const chatId = settings.get('telegram.chatId');
    if (token === null || chatId === '') {
      throw new CodedError('TELEGRAM_NOT_CONFIGURED', 'Bot token or chat ID is missing');
    }
    try {
      const response = await fetch(`${baseUrl}/bot${encodeURIComponent(token)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        description?: string;
      } | null;
      if (response.ok && body?.ok === true) return '';
      return body?.description ?? `HTTP ${response.status}`;
    } catch (err) {
      // The address contains the encoded token.
      const encoded = encodeURIComponent(token);
      return String(err instanceof Error ? err.message : err)
        .replaceAll(encoded, '***')
        .replaceAll(token, '***');
    }
  };

  const attempt = (text: string): Promise<string> =>
    send(text).catch((err: unknown) => String(err));
  const notify = async (text: string): Promise<void> => {
    if (!settings.get('telegram.enabled')) return;
    if ((await attempt(text)) === '') return;
    await new Promise((done) => setTimeout(done, RETRY_MS));
    if (!settings.get('telegram.enabled')) return;
    const error = await attempt(text);
    if (error !== '') warn(`Telegram message was not sent: ${error}`);
  };

  return {
    sendTest: () => send(i18n.t('telegram.test')),
    postDue({ accountName, scheduledAt }, text) {
      const time = new Date(scheduledAt ?? Date.now()).toLocaleString(i18n.getLanguage(), {
        dateStyle: 'short',
        timeStyle: 'short',
      });
      const start = [...text].slice(0, TEXT_LENGTH).join('');
      void notify(`${i18n.t('telegram.due', { name: accountName, time })}\n\n${start}`);
    },
    postFailed({ accountName }, error) {
      void notify(i18n.t('telegram.failed', { name: accountName, error }));
    },
  };
}
