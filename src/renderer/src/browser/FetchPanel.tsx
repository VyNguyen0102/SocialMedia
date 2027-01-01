import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AccountRow } from '../../../shared/accounts/types';
import type { Fetch, FetchAction, FetchItem } from '../../../shared/collect/fetch';
import { call, errorText } from '../ipc';
import { RiskNotice } from './RiskNotice';

/** The items of every account, in the order in which they are read. */
function groupsOf(items: FetchItem[]): [string, FetchItem[]][] {
  const groups = new Map<string, FetchItem[]>();
  for (const item of items) {
    groups.set(item.accountId, [...(groups.get(item.accountId) ?? []), item]);
  }
  return [...groups];
}

function Item({ item }: { item: FetchItem }): React.JSX.Element {
  const { t } = useTranslation();
  const { status, reason, first, read, added, unsaved } = item;
  let detail = '';
  if (reason) detail = t(`browser.fetch.reason.${reason}`);
  else if (status === 'running') {
    detail = t(first ? 'browser.fetch.readingFirst' : 'browser.fetch.reading', { count: read });
  } else if (status === 'done') {
    if (first) detail = t('browser.fetch.doneFirst', { count: read });
    else detail = t(added > 0 ? 'browser.fetch.doneNew' : 'browser.fetch.doneNone');
  }
  return (
    <li>
      <div className="fetch-item">
        <span>{item.name}</span>
        <span className={status === 'failed' ? 'warning-text' : 'muted'}>
          {added > 0 || status === 'done'
            ? t('browser.fetch.saved', { count: added })
            : t(`browser.fetch.status.${status}`)}
        </span>
      </div>
      {detail && <small className="muted">{detail}</small>}
      {unsaved.length > 0 && (
        <details>
          <summary>{t('browser.fetch.unsaved', { count: unsaved.length })}</summary>
          <ul>
            {unsaved.map(({ channel, text }) => (
              <li key={`${channel} ${text}`}>
                <strong>{channel || t('browser.posts.noName')}</strong>
                <p className="page-post-text">{text}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

/** Progress and result of one pass over the bookmarks of all accounts. */
export function FetchPanel({
  fetch,
  accounts,
  error,
  asksRisk,
  onAccept,
  onClose,
}: {
  fetch: Fetch | null;
  accounts: AccountRow[];
  /** Why the pass could not start. */
  error: string | null;
  asksRisk: boolean;
  onAccept: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = async (action: () => Promise<unknown>): Promise<void> => {
    setFailure(null);
    try {
      await action();
    } catch (err) {
      setFailure(errorText(t, err));
    }
  };
  const run = (action: FetchAction): Promise<void> =>
    attempt(() => call('collect:runFetch', { action }));

  const isDone = fetch?.status === 'done';
  const groups = groupsOf(fetch?.items ?? []);
  const running = fetch?.items.find(({ status }) => status === 'running');
  const added = fetch?.items.reduce((sum, item) => sum + item.added, 0) ?? 0;
  const message = error ?? failure;

  return (
    <aside className="scan-panel" aria-label={t('browser.fetch.title')}>
      <header>
        <strong>
          {t(fetch && !asksRisk ? `browser.fetch.${fetch.status}` : 'browser.fetch.title')}
        </strong>
        <button
          className="button"
          onClick={() => {
            if (isDone) void run('close');
            onClose();
          }}
        >
          {t('common.close')}
        </button>
      </header>
      {message && <p role="alert">{message}</p>}
      {asksRisk ? (
        <RiskNotice onAccept={onAccept} onCancel={onClose} />
      ) : (
        fetch && (
          <>
            {isDone ? (
              <div>
                <p className="scan-count">{added}</p>
                <p className="muted">{t('browser.scan.added')}</p>
              </div>
            ) : (
              <>
                <p className="muted">
                  {t('browser.fetch.progress', {
                    done: fetch.items.filter(({ status }) => status !== 'waiting').length,
                    total: fetch.items.length,
                  })}
                </p>
                {fetch.status === 'running' && <progress />}
                {fetch.waiting && running && (
                  <>
                    <p className="warning-text">{t('browser.scan.waiting')}</p>
                    <button
                      className="button"
                      onClick={() =>
                        void attempt(() => call('browser:open', { id: running.accountId }))
                      }
                    >
                      {t('browser.fetch.showPage')}
                    </button>
                  </>
                )}
                <div className="actions">
                  {fetch.status === 'running' ? (
                    <button className="button" onClick={() => void run('pause')}>
                      {t('browser.scan.pause')}
                    </button>
                  ) : (
                    <button className="button" onClick={() => void run('resume')}>
                      {t('browser.scan.resume')}
                    </button>
                  )}
                  <button className="button" onClick={() => void run('stop')}>
                    {t('browser.scan.stop')}
                  </button>
                </div>
              </>
            )}
            {groups.map(([accountId, items]) => {
              const canRetry = items.some(
                ({ status, reason }) => status !== 'done' && reason !== 'same',
              );
              return (
                <section key={accountId}>
                  <strong>{accounts.find(({ id }) => id === accountId)?.name}</strong>
                  <ul>
                    {items.map((item) => (
                      <Item key={item.bookmarkId} item={item} />
                    ))}
                  </ul>
                  {isDone && canRetry && (
                    <>
                      {items.some(({ reason }) => reason === 'login') && (
                        <p className="warning-text">{t('browser.fetch.loginHelp')}</p>
                      )}
                      <div className="actions">
                        <button
                          className="button"
                          onClick={() =>
                            void attempt(() => call('browser:open', { id: accountId }))
                          }
                        >
                          {t('browser.fetch.showPage')}
                        </button>
                        <button
                          className="button"
                          onClick={() =>
                            void attempt(() => call('collect:retryFetch', { accountId }))
                          }
                        >
                          {t('browser.fetch.retry')}
                        </button>
                      </div>
                    </>
                  )}
                </section>
              );
            })}
            {isDone && fetch.left.length > 0 && (
              <p className="muted">
                {t('browser.fetch.left')}{' '}
                {fetch.left
                  .map(({ name, platform }) =>
                    t(
                      platform === 'instagram'
                        ? 'browser.fetch.leftInstagram'
                        : 'browser.fetch.leftEmpty',
                      { name },
                    ),
                  )
                  .join(', ')}
              </p>
            )}
            {isDone && (
              <Link className="button primary" to="/posts/samples">
                {t('browser.scan.open')}
              </Link>
            )}
          </>
        )
      )}
    </aside>
  );
}
