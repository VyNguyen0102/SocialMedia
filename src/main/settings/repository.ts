import {
  isSettingKey,
  SETTINGS_SCHEMA,
  type SettingDefinition,
  type SettingKey,
  type SettingsContext,
  type SettingValue,
} from '../../shared/settings/schema';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

export interface Logger {
  warn(message: string): void;
}

export interface SettingsRepository {
  get<K extends SettingKey>(key: K): SettingValue<K>;
  set<K extends SettingKey>(key: K, value: SettingValue<K>): SettingValue<K>;
  /** The listener runs after a value is saved. Returns the unsubscribe function. */
  onChange(listener: (key: SettingKey) => void): () => void;
}

function definitionOf<K extends SettingKey>(key: K): SettingDefinition<SettingValue<K>> {
  if (!isSettingKey(key))
    throw new CodedError('UNKNOWN_SETTING', `Unknown setting: ${String(key)}`);
  return SETTINGS_SCHEMA[key];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function createSettingsRepository(
  db: Db,
  getContext: () => SettingsContext,
  logger: Logger = console,
): SettingsRepository {
  const select = db.prepare<[string], string>('SELECT value FROM settings WHERE key = ?').pluck();
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );

  const listeners = new Set<(key: SettingKey) => void>();

  return {
    get(key) {
      const definition = definitionOf(key);
      const stored = select.get(key);
      if (stored !== undefined) {
        const value = parseJson(stored);
        if (definition.validate(value)) return value;
        logger.warn(`Stored value of setting ${key} is invalid; using the default`);
      }
      const fallback = definition.default;
      return typeof fallback === 'function' ? fallback(getContext()) : fallback;
    },
    set(key, value) {
      if (!definitionOf(key).validate(value)) {
        throw new CodedError('INVALID_SETTING_VALUE', `Invalid value for setting ${key}`);
      }
      upsert.run(key, JSON.stringify(value));
      for (const listener of listeners) listener(key);
      return value;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
