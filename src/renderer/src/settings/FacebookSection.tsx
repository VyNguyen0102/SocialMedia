import { useTranslation } from 'react-i18next';
import {
  APP_SECRET_NAME,
  DEFAULT_GRAPH_VERSION,
  SETUP_DOCS,
  type SetupStep,
} from '../../../shared/facebook/types';
import { call } from '../ipc';
import { SecretField, SettingField } from './fields';

export function FacebookSection(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <SettingField
        settingKey="facebook.appId"
        label={t('settings.facebook.appId')}
        invalidText={t('settings.facebook.invalidAppId')}
      />
      <SecretField
        name={APP_SECRET_NAME}
        label={t('settings.facebook.appSecret')}
        hint={t('settings.facebook.secretHint')}
      />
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
