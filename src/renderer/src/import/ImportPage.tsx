import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { ImportCheck, ImportOutcome } from '../../../shared/import/types';
import { call, errorText } from '../ipc';
import { ChatbotPanel } from './ChatbotPanel';

const ERRORS_SHOWN = 100;

export function ImportPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState('');
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };
  const show = (next: ImportCheck | null): void => {
    if (next === null) return;
    setCheck(next);
    setOutcome(null);
  };
  const preview = check?.status === 'checked' ? check.preview : null;

  return (
    <div className="narrow">
      <Link to="/posts">{t('posts.back')}</Link>
      <h1>{t('import.title')}</h1>
      <p className="muted">{t('import.hint')}</p>
      <div className="actions import-start">
        <button
          className="button primary"
          disabled={busy}
          onClick={() => void run(async () => show(await call('import:chooseFile')))}
        >
          {t('import.choose')}
        </button>
        <button
          className="button"
          onClick={() => void run(async () => void (await call('import:saveTemplate')))}
        >
          {t('import.template')}
        </button>
      </div>
      <ChatbotPanel />
      <details className="panel">
        <summary>{t('import.paste')}</summary>
        <div className="field">
          <textarea
            rows={6}
            aria-label={t('import.paste')}
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
          />
        </div>
        <button
          className="button"
          disabled={busy || answer.trim() === ''}
          onClick={() => void run(async () => show(await call('import:checkAnswer', { answer })))}
        >
          {t('import.checkAnswer')}
        </button>
      </details>

      {error && <p role="alert">{error}</p>}
      {check?.status === 'rejected' && (
        <div role="alert">
          {check.code !== 'badColumns' && <p>{t(`import.rejected.${check.code}`)}</p>}
          {check.code === 'badColumns' && check.missing.length > 0 && (
            <p>{t('import.rejected.missing', { columns: check.missing.join(', ') })}</p>
          )}
          {check.code === 'badColumns' && check.unknown.length > 0 && (
            <p>{t('import.rejected.unknown', { columns: check.unknown.join(', ') })}</p>
          )}
        </div>
      )}
      {preview && !outcome && (
        <section aria-label={t('import.result')}>
          <h2>{t('import.summary', { valid: preview.valid, invalid: preview.invalid })}</h2>
          {preview.errors.length > 0 && (
            <table className="status-table">
              <thead>
                <tr>
                  <th>{t('import.row')}</th>
                  <th>{t('import.column')}</th>
                  <th>{t('import.problem')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.errors
                  .slice(0, ERRORS_SHOWN)
                  .map(({ row, column, code, value }, index) => (
                    <tr key={index}>
                      <td>{row}</td>
                      <td>{column}</td>
                      <td>{t(`import.error.${code}`, { value })}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
          {preview.errors.length > ERRORS_SHOWN && (
            <p className="muted">
              {t('import.more', { count: preview.errors.length - ERRORS_SHOWN })}
            </p>
          )}
          <div className="actions">
            <button
              className="button primary"
              disabled={busy || preview.valid === 0}
              onClick={() =>
                void run(async () => setOutcome(await call('import:run', { id: preview.id })))
              }
            >
              {busy ? t('import.running') : t('import.run', { count: preview.valid })}
            </button>
            {preview.invalid > 0 && (
              <button
                className="button"
                onClick={() =>
                  void run(async () => void (await call('import:saveReport', { id: preview.id })))
                }
              >
                {t('import.report')}
              </button>
            )}
          </div>
        </section>
      )}
      {outcome && (
        <section aria-label={t('import.result')}>
          <p role="status">
            {t('import.done', { count: outcome.created })}{' '}
            {outcome.scheduled > 0 && t('import.scheduled', { count: outcome.scheduled })}
          </p>
          {outcome.notScheduled > 0 && (
            <p className="warning-text">
              {t('import.notScheduled', { count: outcome.notScheduled })}
            </p>
          )}
          {outcome.failed.map(({ row, message }) => (
            <p key={row} role="alert">
              {t('import.row')} {row}: {message}
            </p>
          ))}
          <Link to="/posts">{t('import.show')}</Link>
        </section>
      )}
    </div>
  );
}
