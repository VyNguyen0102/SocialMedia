import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { needsAttention, type AccountRow } from '../../../shared/accounts/types';
import { canSchedule } from '../../../shared/scheduler/status';
import {
  BULK_MAX,
  STATUS_FILTERS,
  STATUS_PAGE_SIZE,
  UNKNOWN_RESULT,
  type ChangeResult,
  type StatusFilter,
  type TargetRow,
} from '../../../shared/scheduler/types';
import { SAMPLE_PLATFORMS } from '../../../shared/samples/types';
import { Avatar } from '../accounts/Avatar';
import { useAccounts } from '../accounts/useAccounts';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { formatTime } from '../scheduler/format';
import { SkippedList } from '../scheduler/SkippedList';
import { useLiveData } from '../useLiveData';
import { useLiveQuery } from '../useLiveQuery';
import { AttemptsDialog } from './AttemptsDialog';
import { BulkRescheduleDialog } from './BulkRescheduleDialog';
import { PostsHeader } from './PostsHeader';

type OpenDialog =
  | { kind: 'log'; row: TargetRow }
  | { kind: 'confirmRetry'; row: TargetRow }
  | { kind: 'reschedule' }
  | { kind: 'deleteDrafts' }
  /** retry: the only target can be planned at the suggested time. */
  | { kind: 'result'; text: string; result: ChangeResult; retry: boolean };

const isSamplePlatform = (platform: string): boolean =>
  (SAMPLE_PLATFORMS as readonly string[]).includes(platform);

interface RowActionsProps {
  row: TargetRow;
  account: AccountRow | undefined;
  paused: boolean;
  onOpen: (dialog: OpenDialog) => void;
  onRetry: () => void;
  onOpenPost: () => void;
}

function RowActions({
  row,
  account,
  paused,
  onOpen,
  onRetry,
  onOpenPost,
}: RowActionsProps): React.JSX.Element {
  const { t } = useTranslation();
  const broken = account !== undefined && needsAttention(account);
  return (
    <div className="actions">
      {row.status === 'failed' && (
        <>
          <button
            className="button"
            disabled={broken || paused || account === undefined}
            title={paused ? t('scheduler.paused') : undefined}
            onClick={() =>
              row.lastErrorCode === UNKNOWN_RESULT
                ? onOpen({ kind: 'confirmRetry', row })
                : onRetry()
            }
          >
            {t('status.retry')}
          </button>
          {broken && <Link to="/accounts">{t('status.reconnect')}</Link>}
        </>
      )}
      {row.status === 'posted' &&
        (row.hasPermalink ? (
          <button className="button" onClick={onOpenPost}>
            {t('status.openPost')}
          </button>
        ) : (
          <span className="muted">{t('status.postedManually')}</span>
        ))}
      {row.status === 'posted' && isSamplePlatform(row.platform) && (
        <Link className="button" to={`/posts/samples/new?post=${row.id}`}>
          {t('status.saveAsSample')}
        </Link>
      )}
      {canSchedule(row.status) && (
        <Link className="button" to={`/posts/${row.postId}`}>
          {t('status.edit')}
        </Link>
      )}
      <button className="button" onClick={() => onOpen({ kind: 'log', row })}>
        {t('status.log')}
      </button>
    </div>
  );
}

/** One row for every account that a post goes to. */
export function StatusPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [rawOffset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const accounts = useAccounts()?.accounts ?? [];
  const paused = useLiveData('scheduler:get', 'posts:changed')?.paused ?? false;
  const load = useCallback(
    () => call('targets:list', { filter, offset: rawOffset }),
    [filter, rawOffset],
  );
  const page = useLiveQuery(load, 'posts:changed');

  const total = page?.counts[filter] ?? 0;
  const offset =
    page && rawOffset > 0 && rawOffset >= total
      ? Math.max(0, Math.floor((total - 1) / STATUS_PAGE_SIZE) * STATUS_PAGE_SIZE)
      : rawOffset;
  if (offset !== rawOffset) setOffset(offset);
  const run = async (action: () => Promise<void>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setDialog(null);
      setError(errorText(t, err));
    }
  };
  const showResult = (
    key: 'rescheduled' | 'unscheduled' | 'deleted',
    result: ChangeResult,
  ): void => {
    setSelected([]);
    const counts = { changed: result.changed.length, skipped: result.skipped.length };
    setDialog(
      result.skipped.length === 0
        ? null
        : { kind: 'result', text: t(`status.${key}`, counts), result, retry: false },
    );
  };
  const retry = (id: string, confirmed: boolean): Promise<void> =>
    run(async () => {
      const result = await call('targets:retry', { id, confirmed });
      setDialog(
        result.skipped.length === 0
          ? null
          : { kind: 'result', text: t('status.retryRefused'), result, retry: true },
      );
    });
  const closeDialog = (): void => setDialog(null);
  const toggle = (id: string, on: boolean): void =>
    setSelected(
      on ? [...selected, id].slice(0, BULK_MAX) : selected.filter((other) => other !== id),
    );

  return (
    <>
      <PostsHeader />
      <div className="tag-picker" role="tablist" aria-label={t('posts.tabStatus')}>
        {STATUS_FILTERS.map((id) => (
          <button
            key={id}
            role="tab"
            className="tag-button"
            aria-selected={id === filter}
            onClick={() => {
              setFilter(id);
              setOffset(0);
              setSelected([]);
            }}
          >
            {id === 'all' ? t('status.all') : t(`posts.status.${id}`)} {page?.counts[id] ?? 0}
          </button>
        ))}
      </div>
      {selected.length > 0 && (
        <div className="actions bulk" role="toolbar" aria-label={t('status.bulk')}>
          <span>{t('status.selected', { count: selected.length })}</span>
          <button className="button" onClick={() => setDialog({ kind: 'reschedule' })}>
            {t('scheduler.reschedule')}
          </button>
          <button
            className="button"
            onClick={() =>
              void run(async () =>
                showResult('unscheduled', await call('targets:unschedule', { ids: selected })),
              )
            }
          >
            {t('schedule.unschedule')}
          </button>
          <button className="button" onClick={() => setDialog({ kind: 'deleteDrafts' })}>
            {t('status.deleteDrafts')}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {page?.rows.length === 0 && (
        <div className="empty">
          <p>{page.counts.all === 0 ? t('posts.emptyTitle') : t('status.empty')}</p>
        </div>
      )}
      {page && page.rows.length > 0 && (
        <table className="status-table">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label={t('status.selectAll')}
                  checked={page.rows.every(({ id }) => selected.includes(id))}
                  onChange={(event) => {
                    const ids = page.rows.map(({ id }) => id);
                    const others = selected.filter((id) => !ids.includes(id));
                    setSelected(
                      event.target.checked ? [...others, ...ids].slice(0, BULK_MAX) : others,
                    );
                  }}
                />
              </th>
              <th>{t('status.account')}</th>
              <th>{t('status.post')}</th>
              <th>{t('status.status')}</th>
              <th>{t('status.time')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {page.rows.map((row) => {
              const account = accounts.find(({ id }) => id === row.accountId);
              return (
                <tr key={row.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${row.accountName}: ${row.title}`}
                      checked={selected.includes(row.id)}
                      onChange={(event) => toggle(row.id, event.target.checked)}
                    />
                  </td>
                  <td>
                    <span className="account-cell">
                      {account && <Avatar account={account} />}
                      {row.accountName}
                    </span>
                  </td>
                  <td className="title-cell">
                    {row.title || t('posts.untitled')}
                    {row.status === 'failed' && row.lastError !== null && (
                      <div className="error-text">{row.lastError}</div>
                    )}
                  </td>
                  <td>
                    <span className="badge" data-status={row.status}>
                      {t(`posts.status.${row.status}`)}
                    </span>
                  </td>
                  <td>{row.time !== null && formatTime(row.time, i18n.language)}</td>
                  <td>
                    <RowActions
                      row={row}
                      account={account}
                      paused={paused}
                      onOpen={setDialog}
                      onRetry={() => void retry(row.id, false)}
                      onOpenPost={() => void run(() => call('targets:openPost', { id: row.id }))}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {total > STATUS_PAGE_SIZE && (
        <div className="actions">
          <button
            className="button"
            disabled={offset === 0}
            onClick={() => setOffset(offset - STATUS_PAGE_SIZE)}
          >
            {t('status.previous')}
          </button>
          <span>
            {t('status.range', {
              from: offset + 1,
              to: Math.min(offset + STATUS_PAGE_SIZE, total),
              total,
            })}
          </span>
          <button
            className="button"
            disabled={offset + STATUS_PAGE_SIZE >= total}
            onClick={() => setOffset(offset + STATUS_PAGE_SIZE)}
          >
            {t('status.next')}
          </button>
        </div>
      )}

      {dialog?.kind === 'log' && <AttemptsDialog row={dialog.row} onClose={closeDialog} />}
      {dialog?.kind === 'reschedule' && (
        <BulkRescheduleDialog
          count={selected.length}
          onClose={closeDialog}
          onReschedule={(at) =>
            void run(async () =>
              showResult('rescheduled', await call('targets:reschedule', { ids: selected, at })),
            )
          }
        />
      )}
      {dialog?.kind === 'deleteDrafts' && (
        <Dialog title={t('status.deleteDrafts')} onClose={closeDialog}>
          <p>{t('status.deleteDraftsText', { count: selected.length })}</p>
          <div className="dialog-actions">
            <button className="button" onClick={closeDialog}>
              {t('common.cancel')}
            </button>
            <button
              className="button danger"
              onClick={() =>
                void run(async () =>
                  showResult('deleted', await call('targets:deleteDrafts', { ids: selected })),
                )
              }
            >
              {t('common.delete')}
            </button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'confirmRetry' && (
        <Dialog title={t('status.retry')} onClose={closeDialog}>
          <p>{t('status.maybeLive')}</p>
          <div className="dialog-actions">
            <button className="button" onClick={closeDialog}>
              {t('common.cancel')}
            </button>
            <button
              className="button"
              onClick={() => void run(() => call('targets:openPage', { id: dialog.row.id }))}
            >
              {t('status.openPage')}
            </button>
            <button className="button danger" onClick={() => void retry(dialog.row.id, true)}>
              {t('status.retryAnyway')}
            </button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'result' && (
        <Dialog title={dialog.text} onClose={closeDialog}>
          <SkippedList
            skipped={dialog.result.skipped}
            {...(dialog.retry && {
              onUseSlot: ({ id }, at) =>
                void run(async () =>
                  showResult('rescheduled', await call('targets:reschedule', { ids: [id], at })),
                ),
            })}
          />
          <div className="dialog-actions">
            <button className="button" onClick={closeDialog}>
              {t('common.close')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
