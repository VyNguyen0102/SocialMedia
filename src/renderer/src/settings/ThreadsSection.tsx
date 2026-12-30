import { useTranslation } from 'react-i18next';
import { THREADS_SECRET_NAME } from '../../../shared/threads/types';
import { SecretField, SettingField } from './fields';

export function ThreadsSection(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <p className="muted">{t('threads.setup')}</p>
      <SettingField
        settingKey="threads.appId"
        label={t('threads.appId')}
        invalidText={t('settings.facebook.invalidAppId')}
      />
      <SecretField
        name={THREADS_SECRET_NAME}
        label={t('threads.appSecret')}
        hint={t('settings.facebook.secretHint')}
      />
      <SettingField
        settingKey="threads.redirectUri"
        label={t('threads.redirectUri')}
        invalidText={t('threads.invalidRedirect')}
        hint={t('threads.redirectHint')}
      />
      <p className="muted">{t('threads.mediaHint')}</p>
    </>
  );
}
