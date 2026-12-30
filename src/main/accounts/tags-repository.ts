import { randomUUID } from 'node:crypto';
import { TAG_COLORS, TAG_NAME_MAX, type Tag } from '../../shared/accounts/types';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

export interface TagInput {
  name: string;
  /** One of TAG_COLORS; the first one if left out. */
  color?: string;
}

export interface TagsRepository {
  /** Sorted by name. */
  list(): Tag[];
  create(input: TagInput): Tag;
  update(tag: Tag): Tag;
  delete(id: string): void;
}

function validate({ name, color }: TagInput): { name: string; key: string; color: string } {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '') throw new CodedError('TAG_NAME_REQUIRED', 'Tag name is required');
  if (trimmed.length > TAG_NAME_MAX) {
    throw new CodedError('TAG_NAME_TOO_LONG', `Max ${TAG_NAME_MAX} characters`);
  }
  const chosen = color ?? TAG_COLORS[0];
  if (!(TAG_COLORS as readonly string[]).includes(chosen)) {
    throw new CodedError('INVALID_TAG_COLOR', 'Tag color is not in the palette');
  }
  // NFC, so the same Vietnamese name typed in composed and decomposed form is one tag.
  return { name: trimmed, key: trimmed.normalize('NFC').toLowerCase(), color: chosen };
}

export function createTagsRepository(getDb: () => Db): TagsRepository {
  const assertFree = (key: string, ownId: string | null): void => {
    const id = getDb().prepare('SELECT id FROM tags WHERE name_key = ?').pluck().get(key);
    if (id !== undefined && id !== ownId) {
      throw new CodedError('TAG_NAME_TAKEN', 'A tag with this name already exists');
    }
  };

  return {
    list: () =>
      getDb().prepare<[], Tag>('SELECT id, name, color FROM tags ORDER BY name_key').all(),

    create(input) {
      const { name, key, color } = validate(input);
      assertFree(key, null);
      const id = randomUUID();
      getDb()
        .prepare('INSERT INTO tags (id, name, name_key, color, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, name, key, color, new Date().toISOString());
      return { id, name, color };
    },

    update(tag) {
      const { name, key, color } = validate(tag);
      assertFree(key, tag.id);
      const { changes } = getDb()
        .prepare('UPDATE tags SET name = ?, name_key = ?, color = ? WHERE id = ?')
        .run(name, key, color, tag.id);
      if (changes === 0) throw new CodedError('NOT_FOUND', 'Tag not found');
      return { id: tag.id, name, color };
    },

    delete(id) {
      getDb().prepare('DELETE FROM tags WHERE id = ?').run(id);
    },
  };
}
