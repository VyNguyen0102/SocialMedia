import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTelegramNotifier } from '../../../src/main/notify/telegram';
import { createI18n } from '../../../src/shared/i18n';
import type { SettingKey, SettingValue } from '../../../src/shared/settings/schema';

const TOKEN = '123:secret-token';

function setup(enabled = true) {
  const answer = { status: 200, body: { ok: true } as object, error: null as Error | null };
  const sent: { url: string; text: string }[] = [];
  const warn = vi.fn<(message: string) => void>();
  const values: Partial<Record<SettingKey, unknown>> = {
    'telegram.enabled': enabled,
    'telegram.chatId': '42',
  };
  const telegram = createTelegramNotifier({
    settings: { get: <K extends SettingKey>(key: K) => values[key] as SettingValue<K> },
    getToken: () => TOKEN,
    i18n: { t: createI18n({ lng: 'en' }).t, getLanguage: () => 'en' },
    fetch: (url, init) => {
      sent.push({ url, text: (JSON.parse(init.body) as { text: string }).text });
      if (answer.error) return Promise.reject(answer.error);
      return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
    },
    warn,
  });
  return { telegram, answer, sent, warn, values };
}

const due = { accountName: 'Lan', scheduledAt: new Date(2027, 0, 10, 9, 5).toISOString() };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('TC-1: the test message reports errors without the token', async () => {
  const { telegram, answer } = setup();
  expect(await telegram.sendTest()).toBe('');
  Object.assign(answer, { status: 401, body: { ok: false, description: 'Unauthorized' } });
  expect(await telegram.sendTest()).toBe('Unauthorized');
  answer.error = new Error(`cannot open https://api.telegram.org/bot${TOKEN}/sendMessage`);
  expect(await telegram.sendTest()).not.toContain(TOKEN);
});

it('needs a chat ID', async () => {
  const { telegram, values } = setup();
  values['telegram.chatId'] = '';
  await expect(telegram.sendTest()).rejects.toThrow('missing');
});

it('TC-2, TC-3: reminds of due posts and reports failures', async () => {
  const { telegram, sent } = setup();
  telegram.postDue(due, '😀'.repeat(500));
  telegram.postFailed({ accountName: 'Shop' }, 'Too many calls');
  await vi.runAllTimersAsync();
  expect(sent).toHaveLength(2);
  const [head, , text] = sent[0]?.text.split('\n') ?? [];
  expect(head).toContain('Lan');
  expect(head).toContain('9:05');
  expect(text).toBe('😀'.repeat(200));
  expect(sent[1]?.text).toContain('Shop');
  expect(sent[1]?.text).toContain('Too many calls');
});

it('TC-4: tries once more after 30 s, then logs', async () => {
  const { telegram, answer, sent, warn } = setup();
  Object.assign(answer, { status: 500, body: {} });
  telegram.postDue(due, 'Hi');
  await vi.advanceTimersByTimeAsync(29_000);
  expect(sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(sent).toHaveLength(2);
  expect(warn).toHaveBeenCalledTimes(1);
  await vi.runAllTimersAsync();
  expect(sent).toHaveLength(2);
});

it('TC-5: sends nothing while turned off', async () => {
  const { telegram, sent } = setup(false);
  telegram.postDue(due, 'Hi');
  telegram.postFailed({ accountName: 'Shop' }, 'x');
  await vi.runAllTimersAsync();
  expect(sent).toHaveLength(0);
});

it('scrubs URL-encoded bot tokens from thrown fetch errors', async () => {
  const token = '123456:fake-secret-token';
  const telegram = createTelegramNotifier({
    settings: {
      get: ((key: string) => (key === 'telegram.chatId' ? '1' : true)) as never,
    },
    getToken: () => token,
    i18n: { t: ((key: string) => key) as never, getLanguage: () => 'en' },
    fetch: (url) => Promise.reject(new Error(`Failed to fetch ${url}`)),
  });
  const message = await telegram.sendTest();
  expect(message).not.toContain('123456');
  expect(message).not.toContain('fake-secret-token');
  expect(message).toContain('/bot***/sendMessage');
});
