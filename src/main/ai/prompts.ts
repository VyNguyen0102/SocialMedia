import { randomUUID } from 'node:crypto';
import { builtInPrompts, promptProblem, type PromptTemplate } from '../../shared/ai/prompts';
import type { Db } from '../db/database';
import type { IpcHandlers } from '../ipc/register';
import { CodedError, toIpcResult } from '../ipc/result';

export interface PromptsRepository {
  /** The built-in templates, then the user's own by name. */
  list(): PromptTemplate[];
  get(id: string): PromptTemplate;
  /** Changes a template, or adds a post template if id is null. Returns the id. */
  save(input: { id: string | null; name: string; body: string }): string;
  reset(id: string): void;
  delete(id: string): void;
}

export function createPromptsRepository(getDb: () => Db): PromptsRepository {
  const list = (): PromptTemplate[] => {
    const rows = getDb()
      .prepare<[], Pick<PromptTemplate, 'id' | 'kind' | 'name' | 'body'>>(
        'SELECT id, kind, name, body FROM prompt_templates ORDER BY name COLLATE NOCASE',
      )
      .all();
    const builtIn = builtInPrompts().map((template) => {
      const row = rows.find(({ id }) => id === template.id);
      return row ? { ...template, body: row.body, edited: true } : template;
    });
    const own = rows
      .filter(({ id }) => builtIn.every((template) => template.id !== id))
      .map((row) => ({ ...row, builtIn: false, edited: false }));
    return [...builtIn, ...own];
  };
  const get = (id: string): PromptTemplate => {
    const template = list().find((item) => item.id === id);
    if (!template) throw new CodedError('NOT_FOUND', 'Prompt template not found');
    return template;
  };
  const remove = (id: string): void => {
    getDb().prepare('DELETE FROM prompt_templates WHERE id = ?').run(id);
  };

  return {
    list,
    get,

    save({ id: givenId, name, body }) {
      const before = givenId === null ? null : get(givenId);
      const id = before?.id ?? randomUUID();
      const { kind, builtIn } = before ?? { kind: 'post' as const, builtIn: false };
      const others = list().filter((item) => !item.builtIn && item.id !== id);
      const problem = promptProblem(
        { kind, name, body, builtIn },
        others.map((item) => item.name),
      );
      if (problem) throw new CodedError('INVALID_PROMPT', JSON.stringify(problem));
      getDb()
        .prepare(
          `INSERT INTO prompt_templates (id, kind, name, body, created_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, body = excluded.body`,
        )
        .run(id, kind, builtIn ? '' : name.trim(), body, new Date().toISOString());
      return id;
    },

    reset(id) {
      if (get(id).builtIn) remove(id);
    },

    delete(id) {
      if (get(id).builtIn) throw new CodedError('INVALID_PROMPT', 'Built-in templates stay');
      remove(id);
    },
  };
}

export function createPromptHandlers(
  prompts: PromptsRepository,
  onChanged: () => void,
): IpcHandlers {
  const change = <T>(run: () => T) =>
    toIpcResult(() => {
      const value = run();
      onChanged();
      return value;
    });
  return {
    'prompts:list': () => toIpcResult(() => prompts.list()),
    'prompts:save': (_event, input) => change(() => prompts.save(input)),
    'prompts:reset': (_event, { id }) => change(() => prompts.reset(id)),
    'prompts:delete': (_event, { id }) => change(() => prompts.delete(id)),
  };
}
