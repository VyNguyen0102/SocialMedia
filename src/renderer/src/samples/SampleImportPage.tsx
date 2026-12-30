import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { SampleImportCheck, SampleImportOutcome } from '../../../shared/samples/import';
import { RejectionText, RowErrors } from '../import/CheckResult';
import { call, errorText } from '../ipc';

export function SampleImportPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [check, setCheck] = useState<SampleImportCheck | null>(null);
  const [outcome, setOutcome] = useState<SampleImportOutcome | null>(null);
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
  const choose = async (): Promise<void> => {
    const next = await call('samples:chooseFile');
    if (next === null) return;
    setCheck(next);
    setOutcome(null);
  };
  const preview = check?.status === 'checked' ? check.preview : null;
  const valid = preview ? preview.added + preview.updated : 0;

  return (
    <div className="narrow">
      <Link to="/posts/samples">{t('samples.back')}</Link>
      <h1>{t('samples.import.title')}</h1>
      <p className="muted">{t('samples.import.hint')}</p>
      <div className="actions import-start">
        <button className="button primary" disabled={busy} onClick={() => void run(choose)}>
          {t('import.choose')}
        </button>
        <button
          className="button"
          onClick={() => void run(async () => void (await call('samples:saveTemplate')))}
        >
          {t('import.template')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {check?.status === 'rejected' && <RejectionText rejection={check} />}
      {preview && !outcome && (
        <section aria-label={t('import.result')}>
          <h2>
            {t('samples.import.summary', {
              ...{ added: preview.added, updated: preview.updated, invalid: preview.invalid },
            })}
          </h2>
          <RowErrors
            errors={preview.errors.map(({ row, column, code, value }) => ({
              ...{ row, column },
              text: t(`samples.problem.${code}`) + (value === '' ? '' : `: ${value}`),
            }))}
          />
          <div className="actions">
            <button
              className="button primary"
              disabled={busy || valid === 0}
              onClick={() =>
                void run(async () => setOutcome(await call('samples:import', { id: preview.id })))
              }
            >
              {busy ? t('import.running') : t('import.run', { count: valid })}
            </button>
            {preview.invalid > 0 && (
              <button
                className="button"
                onClick={() =>
                  void run(async () => void (await call('samples:saveReport', { id: preview.id })))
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
            {t('samples.import.done', { added: outcome.added, updated: outcome.updated })}
          </p>
          {outcome.failed.map(({ row, message }) => (
            <p key={row} role="alert">
              {t('import.row')} {row}: {message}
            </p>
          ))}
          <Link to="/posts/samples">{t('samples.import.show')}</Link>
        </section>
      )}
    </div>
  );
}
