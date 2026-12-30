import { describe, expect, it, vi } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createMainI18n } from '../../../src/main/i18n';
import { getOsLocale } from '../../../src/main/locale/os-locale';
import { createSettingsHandlers } from '../../../src/main/settings/handlers';
import { createSettingsRepository } from '../../../src/main/settings/repository';
import { catalogs, createI18n } from '../../../src/shared/i18n';
import { useTempDb } from '../helpers/temp-db';

vi.mock('electron', () => ({ app: {} }));

const { openDb } = useTempDb();

function setup(osLocale: () => string) {
  const db = openDb();
  migrate(db, bundledMigrations);
  const warn = vi.fn();
  const settings = createSettingsRepository(db, () => ({ osLocale: osLocale() }), { warn });
  return { db, settings };
}

const save = (db: ReturnType<typeof openDb>, key: string, value: unknown) =>
  db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(key, JSON.stringify(value));

describe('language', () => {
  it.each([
    [undefined, ['vi-VN'], 'en', 'vi'],
    [undefined, ['en-US'], 'vi', 'en'],
    [undefined, ['fr-FR'], 'en', 'en'],
    [undefined, ['VI_vn'], 'en', 'vi'],
    [undefined, [], 'vi', 'vi'],
    [undefined, [], '', 'en'],
    ['en', ['vi-VN'], 'vi', 'en'],
    ['vi', ['en-US'], 'en', 'vi'],
    ['de', ['vi-VN'], 'en', 'vi'],
  ])('TC-5: saved %s, system %j, Chromium %s gives %s', (saved, preferred, locale, expected) => {
    const app = {
      isPackaged: true,
      getPreferredSystemLanguages: () => preferred,
      getLocale: () => locale,
    };
    const { db, settings } = setup(() => getOsLocale({ app, argv: [] }));
    if (saved) save(db, 'ui.language', saved);
    expect(settings.get('ui.language')).toBe(expected);
  });

  it('TC-7: a missing or unknown last section opens Accounts', () => {
    const { db, settings } = setup(() => 'en');
    expect(settings.get('ui.lastSection')).toBe('accounts');
    for (const value of ['old-route', '']) {
      save(db, 'ui.lastSection', value);
      expect(settings.get('ui.lastSection')).toBe('accounts');
    }
    settings.set('ui.lastSection', 'posts');
    expect(settings.get('ui.lastSection')).toBe('posts');
  });

  it('TC-8: missing and empty Vietnamese texts fall back to English', () => {
    const { nav } = catalogs.vi.translation;
    const i18n = createI18n({
      lng: 'vi',
      resources: {
        ...catalogs,
        vi: { translation: { nav: { accounts: nav.accounts, media: '' } } },
      },
    });
    expect(i18n.t('nav.posts')).toBe('Posts');
    expect(i18n.t('nav.media')).toBe('Media');
    expect(i18n.t('nav.accounts')).toBe('Tài khoản');
  });

  it('TC-9: the main process follows language changes', () => {
    const { settings } = setup(() => 'en');
    const i18n = createMainI18n(settings);
    const listeners = [vi.fn(), vi.fn()];
    listeners.forEach((listener) => i18n.onLanguageChanged(listener));
    expect(i18n.t('nav.posts')).toBe('Posts');

    const set = createSettingsHandlers(settings)['settings:set'];
    void set?.({} as never, { key: 'ui.language', value: 'vi' });
    void set?.({} as never, { key: 'ui.language', value: 'vi' });
    expect(i18n.getLanguage()).toBe('vi');
    expect(i18n.t('nav.posts')).toBe('Bài viết');
    for (const listener of listeners) expect(listener.mock.calls).toEqual([['vi']]);
  });
});
