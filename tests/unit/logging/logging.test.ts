import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLogger, logFile, type LoggerOptions } from '../../../src/main/logging/logger';
import { readLogs } from '../../../src/main/logging/reader';
import { formatForLog, redactText } from '../../../src/main/logging/redact';
import { useTempDb } from '../helpers/temp-db';

const { tempPath } = useTempDb();
const newFolder = () => join(dirname(tempPath()), 'logs');

function setup(options: Partial<LoggerOptions> = {}) {
  const folder = newFolder();
  const secrets = new Set<string>();
  const logger = createLogger({
    ...{ folder, isPackaged: false, getSecrets: () => secrets, print: false },
    ...options,
  });
  return { folder, secrets, logger, read: () => readFileSync(logFile(folder), 'utf8') };
}

describe('writing', () => {
  it('TC-11: writes to app.log; debug entries only in development', () => {
    for (const isPackaged of [true, false]) {
      const t = setup({ isPackaged });
      t.logger.debug('details');
      t.logger.info('started');
      const header = /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}\] \[info\] started$/m;
      expect(t.read()).toMatch(header);
      expect(t.read().includes('[debug] details')).toBe(!isPackaged);
    }
  });

  it('TC-1: keeps app.log and five archives without losing entries', () => {
    const t = setup({ maxSize: 200 });
    for (let i = 1; i <= 100; i++) t.logger.info(`entry-${i}.`);
    const files = [0, 1, 2, 3, 4, 5].map((archive) => logFile(t.folder, archive));
    expect(readdirSync(t.folder)).toHaveLength(6);
    // Oldest file first: the numbers continue without a gap up to the last entry.
    const text = files
      .reverse()
      .map((file) => readFileSync(file, 'utf8'))
      .join('');
    const numbers = [...text.matchAll(/entry-(\d+)\./g)].map((match) => Number(match[1]));
    expect(numbers).toEqual(numbers.map((_, index) => 101 - numbers.length + index));
    expect(numbers.length).toBeLessThan(100);
  });

  it('TC-5: hides stored secrets until they are deleted', () => {
    const t = setup();
    t.secrets.add('my-custom-secret-42').add('short');
    t.logger.info('one my-custom-secret-42 short');
    t.secrets.clear();
    t.logger.info('two my-custom-secret-42');
    expect(t.read()).toContain('one *** short');
    expect(t.read()).toContain('two my-custom-secret-42');
  });
});

// Put together here, so that secret scanners do not take them for real keys.
const BOT_TOKEN = `123456789:${'x'.repeat(35)}`;
const API_KEY = ['sk', 'abc123456'].join('-');

describe('redaction', () => {
  it.each([
    ['EAABwz123456', '***'],
    [`key ${API_KEY} used`, 'key *** used'],
    ['Authorization: Bearer xyz789', 'Authorization: Bearer ***'],
    ['authorization: basic dXNlcjpw', 'authorization: basic ***'],
    ['x-api-key: k123456', 'x-api-key: ***'],
    ['x-goog-api-key: g123456', 'x-goog-api-key: ***'],
    [`AIza${'x'.repeat(13)}`, '***'],
    ['r8_abc12345', '***'],
    ['gsk_abc12345', '***'],
    [BOT_TOKEN, '***'],
    [
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
      'https://api.telegram.org/bot***/sendMessage',
    ],
    [
      'https://graph.facebook.com/v19.0/me?access_token=EAAtok123&client_secret=cs123456',
      'https://graph.facebook.com/v19.0/me?access_token=***&client_secret=***',
    ],
    ['http://user:p4ssw0rd@proxy.local:8080', 'http://user:***@proxy.local:8080'],
    ['{"apiKey":"ab\\"cd","n":1}', '{"apiKey":"***","n":1}'],
  ])('TC-2: %s', (text, expected) => {
    expect(redactText(text)).toBe(expected);
  });

  it.each([
    ...['task-list updated', 'task-123 done', 'desk-top layout', 'risk-free', 'skip-intro'],
    ...['keyboard key pressed', 'http://localhost:8080/a@b', '2026-01-01 10:00:00'],
  ])('TC-2: leaves "%s" unchanged', (text) => {
    expect(redactText(text)).toBe(text);
  });

  it('TC-6: looks into objects and errors', () => {
    const data: Record<string, unknown> = {
      accessToken: 'abc123456',
      nested: { url: 'https://x.com?access_token=EAAx123456', list: [{ password: 'hunter2' }] },
    };
    data['self'] = data;
    const text = formatForLog(['Failed:', data, new Error(`bad key ${API_KEY}`)]);
    expect(text).not.toMatch(/abc123456|EAAx|hunter2/);
    expect(text).toContain("accessToken: '***'");
    expect(text).toContain('bad key ***');
    expect(text).toContain('logging.test.ts'); // The stack is kept.
    expect(data['accessToken']).toBe('abc123456');

    const error = Object.assign(new Error('x'), { config: { password: "it's secret" } });
    expect(formatForLog([error])).not.toContain('secret');
  });
});

describe('reading', () => {
  const line = (n: number, level = 'info') =>
    `[2026-01-01 00:00:00.${String(n).padStart(3, '0')}] [${level}] entry ${n}`;
  const write = (folder: string, archive: number, lines: string[]) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(logFile(folder, archive), `${lines.join('\n')}\n`);
  };

  it('TC-3, TC-10: newest first, from all files, with whole stack traces', async () => {
    const folder = newFolder();
    write(
      folder,
      2,
      Array.from({ length: 600 }, (_, i) => line(i)),
    );
    write(folder, 1, ['lost line', 'lost too', line(700, 'error'), '  at a.ts:1', '  at b.ts:2']);
    write(folder, 0, [line(800), line(801, 'debug')]);

    const all = await readLogs(folder, 'all');
    expect(all.entries).toHaveLength(500);
    expect(all.malformedLines).toBe(2);
    expect(all.entries.slice(0, 4).map((entry) => entry.text)).toEqual([
      ...['entry 801', 'entry 800', 'entry 700\n  at a.ts:1\n  at b.ts:2', 'entry 599'],
    ]);
    const errors = await readLogs(folder, 'error');
    expect(errors.entries).toEqual([
      expect.objectContaining({ level: 'error', time: '2026-01-01 00:00:00.700' }),
    ]);
  });

  it('TC-9: no files, and files that cannot be read', async () => {
    const folder = newFolder();
    expect(await readLogs(folder, 'all')).toEqual({ entries: [], malformedLines: 0, error: null });
    write(folder, 1, [line(1)]);
    mkdirSync(logFile(folder)); // Reading a folder fails on every system.
    const page = await readLogs(folder, 'all');
    expect(page.error).toContain('EISDIR');
    expect(page.entries).toHaveLength(1);
  });
});
