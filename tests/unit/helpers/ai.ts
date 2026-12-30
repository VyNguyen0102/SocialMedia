import { vi } from 'vitest';
import type { AiFetch } from '../../../src/main/ai/http';
import type { AiProviderConfig } from '../../../src/main/ai/registry';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import type { Db } from '../../../src/main/db/database';
import { migrate } from '../../../src/main/db/migrate';
import { createSecretStore, type SecretStore } from '../../../src/main/secrets/store';

export interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** Parsed JSON, or the raw body. */
  body: unknown;
}

export type Answer = Response | Error | 'never';

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

/** Records requests and answers them one after another; the last answer repeats. */
export function fakeFetch(answer: (sent: Sent, index: number) => Answer) {
  const sent: Sent[] = [];
  const fetch: AiFetch = vi.fn((url: string, init: RequestInit) => {
    const request: Sent = {
      method: init.method ?? 'GET',
      url,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    };
    sent.push(request);
    const result = answer(request, sent.length - 1);
    if (result === 'never') return new Promise<Response>(() => undefined);
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  });
  return { fetch, sent };
}

export function config(values: Partial<AiProviderConfig>): AiProviderConfig {
  return {
    ...{ id: 'p1', kind: 'llm', type: 'openai', name: 'P', baseUrl: 'http://ai.test/v1' },
    ...{ model: 'm1', options: {}, key: null },
    ...values,
  };
}

/** Migrated database with a secret store that keeps values readable. */
export function prepare(db: Db): { getDb: () => Db; secrets: SecretStore } {
  migrate(db, bundledMigrations);
  const secrets = createSecretStore(() => db, {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (data) => data.toString(),
  });
  return { getDb: () => db, secrets };
}
