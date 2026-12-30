import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TELEGRAM_TOKEN_NAME } from '../../../shared/notify/types';
import { call, errorText } from '../ipc';
import { SecretField, SettingField } from './fields';

export function NotificationsSection(): React.JSX.Element {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    void window.api.settings.get('telegram.enabled').then(setEnabled);
  }, []);

  const sendTest = async (): Promise<void> => {
    setSending(true);
    setResult(null);
    setResult(await call('telegram:test').catch((err: unknown) => errorText(t, err)));
    setSending(false);
  };

  return (
    <>
      <h2>Telegram</h2>
      <p className="muted">{t('settings.telegram.hint')}</p>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => {
            setEnabled(event.target.checked);
            void window.api.settings.set('telegram.enabled', event.target.checked);
          }}
        />{' '}
        {t('settings.telegram.enabled')}
      </label>
      <SecretField
        name={TELEGRAM_TOKEN_NAME}
        label={t('settings.telegram.token')}
        hint={t('settings.telegram.tokenHint')}
      />
      <SettingField
        settingKey="telegram.chatId"
        label={t('settings.telegram.chatId')}
        invalidText={t('settings.telegram.invalidChatId')}
        hint={t('settings.telegram.chatIdHint')}
      />
      <SettingField
        settingKey="telegram.proxyUrl"
        label={t('settings.telegram.proxy')}
        invalidText={t('settings.telegram.invalidProxy')}
        hint={t('settings.telegram.proxyHint')}
      />
      <div>
        <button className="button" disabled={sending} onClick={() => void sendTest()}>
          {t('settings.telegram.sendTest')}
        </button>
      </div>
      {result === '' && <p role="status">{t('settings.telegram.sent')}</p>}
      {result && <p role="alert">{result}</p>}
    </>
  );
}
