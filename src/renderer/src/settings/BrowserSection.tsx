import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, errorText } from '../ipc';

export function BrowserSection(): React.JSX.Element {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const open = async (): Promise<void> => {
    const problem = await call('assisted:openSelectorFolder').catch((err: unknown) =>
      errorText(t, err),
    );
    setError(problem || null);
  };
  return (
    <div className="field">
      <span className="field-label">{t('assisted.start')}</span>
      <p className="muted">{t('settings.browser.selectorsHint')}</p>
      <div>
        <button className="button" onClick={() => void open()}>
          {t('settings.browser.openFolder')}
        </button>
      </div>
      {error !== null && <p role="alert">{error}</p>}
    </div>
  );
}
