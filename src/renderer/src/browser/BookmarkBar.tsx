import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BOOKMARK_NAME_MAX,
  cleanAddress,
  pageName,
  type Bookmark,
} from '../../../shared/browser/bookmarks';
import type { BrowserInfo } from '../../../shared/browser/tabs';
import { call, errorText } from '../ipc';

/** The bookmarks of the active account. The web page would cover a menu, so this is a bar. */
export function BookmarkBar({
  tab,
  bookmarks,
}: {
  tab: BrowserInfo['tabs'][number];
  bookmarks: Bookmark[];
}): React.JSX.Element {
  const { t } = useTranslation();
  const { accountId } = tab;
  const url = cleanAddress(tab.url);
  /** Address of the page whose name is being typed. */
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const own = bookmarks.filter((bookmark) => bookmark.accountId === accountId);
  const current = own.find((bookmark) => bookmark.url === url);

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    try {
      await action();
      setEditing(null);
      setError(null);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <>
      <div className="bookmark-bar">
        {editing === url ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('name'));
              void run(() => call('bookmarks:save', { accountId, url, name }));
            }}
          >
            <input
              autoFocus
              name="name"
              aria-label={t('browser.bookmarks.name')}
              maxLength={BOOKMARK_NAME_MAX}
              defaultValue={current?.name ?? pageName(tab.title)}
            />
            <button className="button primary">{t('common.save')}</button>
            {current && (
              <button
                type="button"
                className="button"
                onClick={() => void run(() => call('bookmarks:delete', { id: current.id }))}
              >
                {t('browser.bookmarks.remove')}
              </button>
            )}
            <button type="button" className="button" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </button>
          </form>
        ) : (
          <button className="button" onClick={() => setEditing(url)}>
            {current ? `★ ${t('browser.bookmarks.edit')}` : `☆ ${t('browser.bookmarks.add')}`}
          </button>
        )}
        <nav aria-label={t('browser.bookmarks.title')}>
          {own.map((bookmark) => (
            <button
              key={bookmark.id}
              className="link"
              title={bookmark.url}
              aria-current={bookmark === current ? 'page' : undefined}
              onClick={() =>
                void run(() => call('browser:navigate', { id: accountId, address: bookmark.url }))
              }
            >
              {bookmark.name}
            </button>
          ))}
        </nav>
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
