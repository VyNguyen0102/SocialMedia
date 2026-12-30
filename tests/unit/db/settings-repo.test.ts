import { describe, expect, it, vi } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createSettingsRepository } from '../../../src/main/settings/repository';
import { useTempDb } from '../helpers/temp-db';

const { openDb, tempPath } = useTempDb();
const context = (osLocale: string) => () => ({ osLocale });

describe('settings repository', () => {
  it('TC-4: values persist across reopen; never-set keys use the default', () => {
    const path = tempPath();
    const first = openDb(path);
    migrate(first, bundledMigrations);
    expect(createSettingsRepository(first, context('vi-VN')).get('ui.language')).toBe('vi');
    expect(createSettingsRepository(first, context('en-US')).get('ui.language')).toBe('en');
    createSettingsRepository(first, context('en-US')).set('ui.language', 'vi');
    first.close();

    const second = openDb(path);
    expect(createSettingsRepository(second, context('en-US')).get('ui.language')).toBe('vi');
  });

  it.each(['{bad json', '"fr"'])(
    'TC-10: stored value %s falls back to the default with one warning',
    (raw) => {
      const db = openDb();
      migrate(db, bundledMigrations);
      db.prepare('INSERT INTO settings VALUES (?, ?)').run('ui.language', raw);
      const warn = vi.fn();

      const settings = createSettingsRepository(db, context('vi-VN'), { warn });
      expect(settings.get('ui.language')).toBe('vi');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('ui.language'));
      expect(db.prepare('SELECT value FROM settings').pluck().get()).toBe(raw);
    },
  );
});
