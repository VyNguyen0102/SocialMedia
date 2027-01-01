import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountRow } from '../../../shared/accounts/types';
import type { Bookmark } from '../../../shared/browser/bookmarks';
import { useLiveData } from '../useLiveData';

/** Chooses the accounts and bookmarks that are left out when new posts are read. */
export function FetchOptions({
  accounts,
  bookmarks,
  onClose,
}: {
  accounts: AccountRow[];
  bookmarks: Bookmark[];
  onClose: () => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const states = useLiveData('collect:bookmarks', 'browser:changed');
  const [excluded, setExcluded] = useState<Set<string> | null>(null);
  useEffect(() => {
    void window.api.settings.get('collect.excluded').then((ids) => setExcluded(new Set(ids)));
  }, []);

  const toggle = (id: string): void => {
    const next = new Set(excluded);
    if (!next.delete(id)) next.add(id);
    setExcluded(next);
  };
  const save = async (): Promise<void> => {
    const known = new Set([...accounts, ...bookmarks].map(({ id }) => id));
    await window.api.settings.set(
      'collect.excluded',
      [...(excluded ?? [])].filter((id) => known.has(id)),
    );
    onClose();
  };
  const stateOf = (id: string) => states?.find(({ bookmarkId }) => bookmarkId === id);
  const detailOf = (id: string): string => {
    const state = stateOf(id);
    if (!state?.readable) return t('browser.fetch.options.unreadable');
    if (state.readAt === null) return t('browser.fetch.options.never');
    const date = new Date(state.readAt).toLocaleDateString(i18n.language);
    return t('browser.fetch.options.last', { date });
  };

  return (
    <aside className="scan-panel" aria-label={t('browser.fetch.options.title')}>
      <header>
        <strong>{t('browser.fetch.options.title')}</strong>
        <button className="button" onClick={onClose}>
          {t('common.close')}
        </button>
      </header>
      <p className="muted">{t('browser.fetch.options.hint')}</p>
      {excluded &&
        states &&
        accounts
          .filter(({ authMode }) => authMode === 'browser')
          .map(({ id, name, platform }) => {
            const own = bookmarks.filter(({ accountId }) => accountId === id);
            const canRead = own.some((bookmark) => stateOf(bookmark.id)?.readable);
            return (
              <section key={id}>
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={!canRead}
                    checked={canRead && !excluded.has(id)}
                    onChange={() => toggle(id)}
                  />
                  <strong>{name}</strong>
                </label>
                {platform === 'instagram' ? (
                  <p className="muted">{t('browser.fetch.options.instagram')}</p>
                ) : own.length === 0 ? (
                  <p className="muted">{t('browser.fetch.options.empty')}</p>
                ) : (
                  <ul>
                    {own.map((bookmark) => {
                      const readable = stateOf(bookmark.id)?.readable ?? false;
                      return (
                        <li key={bookmark.id}>
                          <label className="check">
                            <input
                              type="checkbox"
                              disabled={!readable || excluded.has(id)}
                              checked={readable && !excluded.has(id) && !excluded.has(bookmark.id)}
                              onChange={() => toggle(bookmark.id)}
                            />
                            {bookmark.name}
                          </label>
                          <small className="muted">{detailOf(bookmark.id)}</small>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
      <button className="button primary" disabled={!excluded} onClick={() => void save()}>
        {t('browser.fetch.options.save')}
      </button>
    </aside>
  );
}
