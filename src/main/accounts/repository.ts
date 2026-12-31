import { randomUUID } from 'node:crypto';
import {
  ACCOUNT_NAME_MAX,
  ACCOUNT_NOTE_MAX,
  type Account,
  type AccountStatus,
  type AccountType,
  type AuthMode,
  type CheckReason,
  type Platform,
} from '../../shared/accounts/types';
import type { NetworkSettings } from '../../shared/accounts/network';
import { DEFAULT_QUEUE_RULES, isQueueRules, type QueueRules } from '../../shared/scheduler/slots';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

export interface NewAccount {
  platform: Platform;
  type: AccountType;
  name: string;
  externalId?: string;
  status?: AccountStatus;
}

export interface AccountsRepository {
  /** Oldest first. */
  list(): Account[];
  get(id: string): Account;
  create(account: NewAccount): Account;
  /** Updates the api account with the same external id, or creates it. */
  upsert(account: NewAccount & { externalId: string }): Account;
  /** Also clears the notes of earlier checks. */
  setStatus(id: string, status: AccountStatus): void;
  /** Saves the result of a check that got an answer. */
  recordCheck(id: string, status: AccountStatus, reason: CheckReason | null): void;
  /** Notes that a check got no answer; keeps the status. */
  recordCheckFailure(id: string, error: string): void;
  setExternalId(id: string, externalId: string): void;
  setAvatarPath(id: string, path: string | null): void;
  setNote(id: string, note: string): void;
  /** Tag ids per account id. */
  tagLinks(): Map<string, string[]>;
  setTag(accountId: string, tagId: string, assigned: boolean): void;
  getQueueRules(id: string): QueueRules;
  setQueueRules(id: string, rules: QueueRules): void;
  getNetwork(id: string): NetworkSettings;
  setNetwork(id: string, settings: NetworkSettings): void;
  /** ISO time; null if the token does not end. */
  getTokenExpiry(id: string): string | null;
  setTokenExpiry(id: string, time: string): void;
}

const COLUMNS = `id, platform, type, auth_mode AS authMode, external_id AS externalId, name,
  avatar_path AS avatarPath, status, last_checked_at AS lastCheckedAt,
  last_check_error AS lastCheckError, last_check_failed_at AS lastCheckFailedAt, partition, note`;

/** Personal accounts use the website; all others use an official API. */
function authModeOf(type: AccountType): AuthMode {
  return type === 'personal' ? 'browser' : 'api';
}

function cleanName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '' || trimmed.length > ACCOUNT_NAME_MAX) {
    throw new CodedError(
      'INVALID_ACCOUNT_NAME',
      `Account name must have 1 to ${ACCOUNT_NAME_MAX} characters`,
    );
  }
  return trimmed;
}

export function createAccountsRepository(getDb: () => Db): AccountsRepository {
  const now = (): string => new Date().toISOString();

  const update = (id: string, values: Record<string, string | number | null>): void => {
    const columns = Object.keys(values).map((column) => `${column} = ?`);
    getDb()
      .prepare(`UPDATE accounts SET ${columns.join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...Object.values(values), now(), id);
  };

  const readSettings = (id: string): Record<string, unknown> => {
    const text = getDb()
      .prepare<[string], string>('SELECT settings FROM accounts WHERE id = ?')
      .pluck()
      .get(id);
    if (text === undefined) throw new CodedError('NOT_FOUND', 'Account not found');
    return JSON.parse(text) as Record<string, unknown>;
  };

  const repository: AccountsRepository = {
    list: () =>
      getDb()
        .prepare<[], Account>(`SELECT ${COLUMNS} FROM accounts ORDER BY created_at, rowid`)
        .all(),

    get(id) {
      const account = getDb()
        .prepare<[string], Account>(`SELECT ${COLUMNS} FROM accounts WHERE id = ?`)
        .get(id);
      if (!account) throw new CodedError('NOT_FOUND', 'Account not found');
      return account;
    },

    create({ platform, type, name, externalId, status }) {
      const id = randomUUID();
      const authMode = authModeOf(type);
      const browser = authMode === 'browser';
      getDb()
        .prepare(
          `INSERT INTO accounts
             (id, platform, type, auth_mode, external_id, name, status, partition, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          platform,
          type,
          authMode,
          externalId ?? null,
          cleanName(name),
          status ?? (browser ? 'logged_out' : 'unknown'),
          browser ? `persist:acct-${id}` : null,
          now(),
          now(),
        );
      return repository.get(id);
    },

    upsert(account) {
      const id = getDb()
        .prepare<[string, string], string>(
          `SELECT id FROM accounts WHERE platform = ? AND external_id = ? AND auth_mode = 'api'`,
        )
        .pluck()
        .get(account.platform, account.externalId);
      if (id === undefined) return repository.create(account);
      update(id, { type: account.type, name: cleanName(account.name) });
      repository.setStatus(id, account.status ?? 'unknown');
      return repository.get(id);
    },

    setStatus: (id, status) =>
      update(id, { status, last_check_error: null, last_check_failed_at: null }),
    recordCheck: (id, status, reason) =>
      update(id, {
        status,
        last_checked_at: now(),
        last_check_error: reason,
        last_check_failed_at: null,
      }),
    recordCheckFailure: (id, error) =>
      update(id, { last_check_error: error, last_check_failed_at: now() }),
    setExternalId: (id, externalId) => update(id, { external_id: externalId }),
    setAvatarPath: (id, path) => update(id, { avatar_path: path }),

    setNote(id, note) {
      if (typeof note !== 'string' || note.length > ACCOUNT_NOTE_MAX) {
        throw new CodedError('INVALID_ACCOUNT_NOTE', 'The note is too long');
      }
      update(repository.get(id).id, { note });
    },

    tagLinks() {
      const links = new Map<string, string[]>();
      const rows = getDb()
        .prepare<[], { accountId: string; tagId: string }>(
          `SELECT account_id AS accountId, tag_id AS tagId
           FROM account_tags JOIN tags ON tags.id = tag_id ORDER BY tags.name_key`,
        )
        .all();
      for (const { accountId, tagId } of rows) {
        links.set(accountId, [...(links.get(accountId) ?? []), tagId]);
      }
      return links;
    },

    setTag(accountId, tagId, assigned) {
      const sql = assigned
        ? 'INSERT OR IGNORE INTO account_tags (account_id, tag_id) VALUES (?, ?)'
        : 'DELETE FROM account_tags WHERE account_id = ? AND tag_id = ?';
      getDb().prepare(sql).run(accountId, tagId);
    },

    getQueueRules(id) {
      const { queue } = readSettings(id);
      return isQueueRules(queue) ? queue : DEFAULT_QUEUE_RULES;
    },
    setQueueRules(id, rules) {
      if (!isQueueRules(rules)) throw new CodedError('INVALID_QUEUE_RULES', 'Invalid queue rules');
      update(id, { settings: JSON.stringify({ ...readSettings(id), queue: rules }) });
    },

    getTokenExpiry(id) {
      const { tokenExpiresAt } = readSettings(id);
      return typeof tokenExpiresAt === 'string' ? tokenExpiresAt : null;
    },
    setTokenExpiry: (id, time) =>
      update(id, { settings: JSON.stringify({ ...readSettings(id), tokenExpiresAt: time }) }),

    getNetwork(id) {
      const settings = getDb()
        .prepare<[string], NetworkSettings>(
          `SELECT proxy_type AS proxyType, proxy_host AS proxyHost, proxy_port AS proxyPort,
             proxy_username AS proxyUsername, user_agent AS userAgent
           FROM accounts WHERE id = ?`,
        )
        .get(id);
      if (!settings) throw new CodedError('NOT_FOUND', 'Account not found');
      return settings;
    },
    setNetwork: (id, settings) =>
      update(id, {
        proxy_type: settings.proxyType,
        proxy_host: settings.proxyHost,
        proxy_port: settings.proxyPort,
        proxy_username: settings.proxyUsername,
        user_agent: settings.userAgent,
      }),
  };
  return repository;
}
