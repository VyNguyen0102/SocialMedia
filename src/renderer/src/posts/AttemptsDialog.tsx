import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { TargetRow } from '../../../shared/scheduler/types';
import { Dialog } from '../components/Dialog';
import { call } from '../ipc';
import { useLiveQuery } from '../useLiveQuery';

/** Every time the app tried to publish a post on one account. */
export function AttemptsDialog({
  row,
  onClose,
}: {
  row: TargetRow;
  onClose: () => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const load = useCallback(() => call('targets:log', { id: row.id }), [row.id]);
  const attempts = useLiveQuery(load, 'posts:changed');
  return (
    <Dialog title={t('status.logTitle', { name: row.accountName })} onClose={onClose}>
      {attempts?.length === 0 && <p className="muted">{t('status.noAttempts')}</p>}
      {attempts && attempts.length > 0 && (
        <table className="status-table">
          <thead>
            <tr>
              <th>{t('status.time')}</th>
              <th>{t('status.result')}</th>
              <th>{t('status.errorCode')}</th>
              <th>{t('status.message')}</th>
            </tr>
          </thead>
          <tbody>
            {attempts.map((attempt) => (
              <tr key={attempt.id}>
                <td>{new Date(attempt.attemptedAt).toLocaleString(i18n.language)}</td>
                <td>{t(`posts.status.${attempt.result}`)}</td>
                <td>{attempt.errorCode ?? '-'}</td>
                <td>{attempt.errorMessage ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </Dialog>
  );
}
