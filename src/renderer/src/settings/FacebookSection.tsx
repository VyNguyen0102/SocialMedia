import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  APP_SECRET_NAME,
  DEFAULT_GRAPH_VERSION,
  SETUP_DOCS,
  type SetupStep,
} from '../../../shared/facebook/types';
import { getIpcErrorCode } from '../../../shared/ipc/errors';
import { APP_SECRET_OWNER_ID } from '../../../shared/secrets/types';
import { call, errorText } from '../ipc';

type Message = { kind: 'saved' | 'error'; text: string } | null;

function MessageText({ message }: { message: Message }): React.JSX.Element | null {
  if (!message) return null;
  return message.kind === 'error' ? (
    <p role="alert">{message.text}</p>
  ) : (
    <p role="status">{message.text}</p>
  );
}

/** Text field for one Facebook setting, saved with its own button. */
function SettingField({
  settingKey,
  label,
  invalidText,
  hint,
  resetLabel,
}: {
  settingKey: 'facebook.appId' | 'facebook.graphVersion';
  label: string;
  invalidText: string;
  hint?: string;
  resetLabel?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    void window.api.settings.get(settingKey).then(setValue);
  }, [settingKey]);

  const save = async (next: string): Promise<void> => {
    try {
      setValue(await window.api.settings.set(settingKey, next.trim()));
      setMessage({ kind: 'saved', text: t('settings.facebook.saved') });
    } catch (err) {
      const invalid = getIpcErrorCode(err) === 'INVALID_SETTING_VALUE';
      setMessage({ kind: 'error', text: invalid ? invalidText : errorText(t, err) });
    }
  };

  return (
    <form
      className="field"
      onSubmit={(event) => {
        event.preventDefault();
        void save(value);
      }}
    >
      <label htmlFor={settingKey}>{label}</label>
      <div className="actions">
        <input id={settingKey} value={value} onChange={(event) => setValue(event.target.value)} />
        <button className="button">{t('common.save')}</button>
        {resetLabel && (
          <button type="button" className="button" onClick={() => void save('')}>
            {resetLabel}
          </button>
        )}
      </div>
      {hint && <p className="muted">{hint}</p>}
      <MessageText message={message} />
    </form>
  );
}

const SECRET = { ownerType: 'app', ownerId: APP_SECRET_OWNER_ID, name: APP_SECRET_NAME } as const;

function AppSecretField(): React.JSX.Element {
  const { t } = useTranslation();
  const [masked, setMasked] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    call('secrets:get', SECRET).then(
      (status) => {
        setMasked(status.masked);
        if (status.unreadable) {
          setMessage({ kind: 'error', text: t('errors.SECRET_UNREADABLE') });
        }
      },
      (err: unknown) => setMessage({ kind: 'error', text: errorText(t, err) }),
    );
  }, [t]);

  const save = async (): Promise<void> => {
    try {
      const saved = await call('secrets:set', { ...SECRET, value: value.trim() });
      setMasked(saved.masked);
      setValue('');
      setMessage({ kind: 'saved', text: t('settings.facebook.saved') });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(t, err) });
    }
  };

  return (
    <form
      className="field"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor="app-secret">{t('settings.facebook.appSecret')}</label>
      <div className="actions">
        <input
          id="app-secret"
          type="password"
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button className="button">{t('common.save')}</button>
      </div>
      {masked !== null && (
        <p data-testid="secret-status">{t('settings.facebook.secretSaved', { masked })}</p>
      )}
      <p className="muted">{t('settings.facebook.secretHint')}</p>
      <MessageText message={message} />
    </form>
  );
}

export function FacebookSection(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <SettingField
        settingKey="facebook.appId"
        label={t('settings.facebook.appId')}
        invalidText={t('settings.facebook.invalidAppId')}
      />
      <AppSecretField />
      <SettingField
        settingKey="facebook.graphVersion"
        label={t('settings.facebook.version')}
        invalidText={t('settings.facebook.invalidVersion')}
        hint={t('settings.facebook.versionHint', { version: DEFAULT_GRAPH_VERSION })}
        resetLabel={t('settings.facebook.reset')}
      />
      <h2>{t('settings.facebook.checklist')}</h2>
      <ol className="checklist">
        {(Object.keys(SETUP_DOCS) as SetupStep[]).map((step) => (
          <li key={step}>
            {t(`settings.facebook.steps.${step}`)}{' '}
            <button className="link" onClick={() => void call('facebook:openDocs', { step })}>
              {t('settings.facebook.docs')}
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}
