import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BACKUP_PASSWORD_MIN,
  type BackupInfo,
  type ExportResult,
} from '../../../shared/backup/types';
import { call, errorText } from '../ipc';

function PasswordField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="password"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function ExportForm(): React.JSX.Element {
  const { t } = useTranslation();
  const [withSecrets, setWithSecrets] = useState(false);
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);

  const run = async (): Promise<void> => {
    setError(null);
    setResult(null);
    if (withSecrets && password.length < BACKUP_PASSWORD_MIN) {
      return setError(t('backup.shortPassword', { count: BACKUP_PASSWORD_MIN }));
    }
    if (withSecrets && password !== repeated) return setError(t('backup.differentPasswords'));
    setBusy(true);
    try {
      const saved = await call('backup:export', { password: withSecrets ? password : null });
      setResult(saved);
      if (saved) {
        setPassword('');
        setRepeated('');
      }
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };

  return (
    <form
      className="narrow"
      onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}
    >
      <h2>{t('backup.export')}</h2>
      <p className="muted">{t('backup.exportText')}</p>
      <label className="field check">
        <span>
          <input
            type="checkbox"
            checked={withSecrets}
            onChange={(event) => setWithSecrets(event.target.checked)}
          />{' '}
          {t('backup.withSecrets')}
        </span>
      </label>
      {withSecrets && (
        <>
          <PasswordField label={t('backup.password')} value={password} onChange={setPassword} />
          <PasswordField label={t('backup.repeat')} value={repeated} onChange={setRepeated} />
          <p className="muted">{t('backup.passwordNote')}</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>
        {busy ? t('backup.exporting') : t('backup.exportButton')}
      </button>
      {result && (
        <div role="status">
          <p>{t('backup.exported', { path: result.path })}</p>
          {result.missingFiles > 0 && (
            <p className="warning-text">{t('backup.missing', { count: result.missingFiles })}</p>
          )}
          {result.unreadableSecrets > 0 && (
            <p className="warning-text">
              {t('backup.unreadable', { count: result.unreadableSecrets })}
            </p>
          )}
        </div>
      )}
    </form>
  );
}

function RestoreForm(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [backup, setBackup] = useState<BackupInfo | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Leaving the page drops the unpacked backup.
  useEffect(() => () => void call('backup:close').catch(() => undefined), []);

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };

  return (
    <section className="narrow">
      <h2>{t('backup.restore')}</h2>
      <p className="muted">{t('backup.restoreText')}</p>
      {error && <p role="alert">{error}</p>}
      {backup ? (
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              call('backup:restore', {
                id: backup.id,
                password: backup.includesSecrets ? password : null,
              }),
            );
          }}
        >
          <p>
            {t('backup.found', {
              time: new Date(backup.createdAt).toLocaleString(i18n.language),
              version: backup.appVersion,
            })}
          </p>
          <p className="warning-text">{t('backup.warning')}</p>
          {backup.includesSecrets && (
            <PasswordField label={t('backup.password')} value={password} onChange={setPassword} />
          )}
          <div className="actions">
            <button className="button primary" disabled={busy}>
              {t('backup.replace')}
            </button>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await call('backup:close');
                  setBackup(null);
                  setPassword('');
                })
              }
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <button
          className="button"
          disabled={busy}
          onClick={() => void run(async () => setBackup(await call('backup:open')))}
        >
          {busy ? t('backup.checking') : t('backup.choose')}
        </button>
      )}
    </section>
  );
}

export function BackupSection(): React.JSX.Element {
  return (
    <>
      <ExportForm />
      <RestoreForm />
    </>
  );
}
