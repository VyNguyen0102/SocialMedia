import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../ipc';
import { useLiveData } from '../useLiveData';

export function AboutSection(): React.JSX.Element {
  const { t } = useTranslation();
  const [current, setCurrent] = useState('');
  const state = useLiveData('update:get', 'update:changed');

  useEffect(() => {
    void window.api.invoke('app:getVersion').then(setCurrent);
  }, []);

  const status = (): string | null => {
    if (!state) return null;
    if (!state.enabled) return t('update.disabled');
    if (state.checking) return t('update.checking');
    return state.result && t(`update.${state.result}`, { version: state.version });
  };
  return (
    <>
      <p>{t('app.version', { version: current })}</p>
      <p>
        <button
          className="button"
          disabled={!state?.enabled || state.checking}
          onClick={() => void call('update:check')}
        >
          {t('update.check')}
        </button>
      </p>
      <p role="status" className="muted">
        {status()}
      </p>
    </>
  );
}
