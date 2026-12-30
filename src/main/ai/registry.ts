import { randomUUID } from 'node:crypto';
import { aiType, keepsKey, validateProvider } from '../../shared/ai/providers';
import type { AiKind, AiProvider, AiProviderInput, AiProviderOptions } from '../../shared/ai/types';
import { APP_SECRET_OWNER_ID } from '../../shared/secrets/types';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';
import { maskSecret } from '../secrets/handlers';
import { SecretUnreadableError, type SecretStore } from '../secrets/store';

/** A provider with its key. Stays in the main process. */
export interface AiProviderConfig {
  id: string;
  kind: AiKind;
  type: string;
  name: string;
  baseUrl: string;
  model: string;
  options: AiProviderOptions;
  key: string | null;
}

export interface AiRegistry {
  /** Oldest first. */
  list(kind: AiKind): AiProvider[];
  /** Creates or changes a provider and returns its id. */
  save(input: AiProviderInput): string;
  delete(id: string): void;
  setDefault(id: string): void;
  /** Throws NOT_FOUND. */
  getConfig(id: string): AiProviderConfig;
  getDefault(kind: AiKind): AiProviderConfig | null;
  /** The form's values as a provider, with the stored key if the field is empty and the server is the same. */
  toConfig(input: AiProviderInput): AiProviderConfig;
}

interface Row {
  id: string;
  kind: AiKind;
  type: string;
  name: string;
  baseUrl: string;
  model: string;
  options: string;
  isDefault: number;
}

const COLUMNS =
  'id, kind, type, name, base_url AS baseUrl, model, options, is_default AS isDefault';
const secretName = (id: string): string => `ai-provider.${id}`;

export function createAiRegistry(getDb: () => Db, secrets: SecretStore): AiRegistry {
  const readKey = (id: string): string | null => {
    try {
      return secrets.getSecret('app', APP_SECRET_OWNER_ID, secretName(id));
    } catch (err) {
      if (err instanceof SecretUnreadableError) return null;
      throw err;
    }
  };
  const rows = (kind: AiKind): Row[] =>
    getDb()
      .prepare<[AiKind], Row>(
        `SELECT ${COLUMNS} FROM ai_providers WHERE kind = ? ORDER BY created_at, id`,
      )
      .all(kind);
  const find = (id: string): Row => {
    const row = getDb()
      .prepare<[string], Row>(`SELECT ${COLUMNS} FROM ai_providers WHERE id = ?`)
      .get(id);
    if (!row) throw new CodedError('NOT_FOUND', 'AI provider not found');
    return row;
  };
  const toProvider = ({ options, isDefault, ...row }: Row): AiProvider => {
    const hasKey = secrets.hasSecret('app', APP_SECRET_OWNER_ID, secretName(row.id));
    const key = hasKey ? readKey(row.id) : null;
    return {
      ...row,
      options: JSON.parse(options) as AiProviderOptions,
      isDefault: isDefault === 1,
      hasKey,
      maskedKey: key === null ? null : maskSecret(key),
    };
  };
  const withKey = ({ options, isDefault: _isDefault, ...row }: Row): AiProviderConfig => ({
    ...row,
    options: JSON.parse(options) as AiProviderOptions,
    key: readKey(row.id),
  });
  const makeDefault = (kind: AiKind, id: string): void => {
    getDb().prepare('UPDATE ai_providers SET is_default = (id = ?) WHERE kind = ?').run(id, kind);
  };

  return {
    list: (kind) => rows(kind).map(toProvider),

    save(input) {
      const { kind, type, options } = input;
      const id = input.id ?? randomUUID();
      const saved = input.id === undefined ? null : find(id);
      if (saved && saved.kind !== kind) {
        throw new CodedError('INVALID_PROVIDER', 'The kind of a provider cannot change');
      }
      const others = rows(kind).filter((row) => row.id !== id);
      const reuse = saved !== null && keepsKey(saved, input);
      const errors = validateProvider(input, {
        takenNames: others.map(({ name }) => name),
        hasKey: reuse && readKey(id) !== null,
      });
      if (!aiType(kind, type) || Object.keys(errors).length > 0) {
        throw new CodedError('INVALID_PROVIDER', `invalid_config: ${JSON.stringify(errors)}`);
      }
      const now = new Date().toISOString();
      const apiKey = input.apiKey.trim();
      getDb().transaction(() => {
        getDb()
          .prepare(
            `INSERT INTO ai_providers
               (id, kind, type, name, base_url, model, options, is_default, created_at, updated_at)
             VALUES (@id, @kind, @type, @name, @baseUrl, @model, @options, @isDefault, @now, @now)
             ON CONFLICT (id) DO UPDATE SET type = @type, name = @name, base_url = @baseUrl,
               model = @model, options = @options, updated_at = @now`,
          )
          .run({
            ...{ id, kind, type, now },
            name: input.name.trim(),
            baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
            model: input.model.trim(),
            options: JSON.stringify(options),
            isDefault: others.length === 0 ? 1 : 0,
          });
        if (apiKey !== '') secrets.setSecret('app', APP_SECRET_OWNER_ID, secretName(id), apiKey);
        else if (saved && !reuse) secrets.deleteSecret('app', APP_SECRET_OWNER_ID, secretName(id));
      })();
      return id;
    },

    delete(id) {
      const { kind, isDefault } = find(id);
      getDb().transaction(() => {
        getDb().prepare('DELETE FROM ai_providers WHERE id = ?').run(id);
        secrets.deleteSecret('app', APP_SECRET_OWNER_ID, secretName(id));
        const next = rows(kind)[0];
        if (isDefault === 1 && next) makeDefault(kind, next.id);
      })();
    },

    setDefault(id) {
      makeDefault(find(id).kind, id);
    },

    getConfig: (id) => withKey(find(id)),

    getDefault(kind) {
      const row = rows(kind).find(({ isDefault }) => isDefault === 1);
      return row ? withKey(row) : null;
    },

    toConfig({ apiKey, id = '', baseUrl, model, ...rest }) {
      const typed = apiKey.trim();
      const saved = id === '' ? undefined : rows(rest.kind).find((row) => row.id === id);
      const reuse = saved !== undefined && keepsKey(saved, { ...rest, baseUrl });
      return {
        ...{ ...rest, id, baseUrl: baseUrl.trim(), model: model.trim() },
        key: typed !== '' ? typed : reuse ? readKey(id) : null,
      };
    },
  };
}
