import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Shown once, before posts are read automatically for the first time. */
export function RiskNotice({
  onAccept,
  onCancel,
}: {
  onAccept: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [accepted, setAccepted] = useState(false);
  return (
    <>
      <strong>{t('browser.scan.risk.title')}</strong>
      <p className="warning-text">
        <strong>{t('browser.scan.risk.strong')}</strong>
      </p>
      <p>{t('browser.scan.risk.text')}</p>
      <p>{t('browser.scan.risk.does')}</p>
      <label className="check">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(event) => setAccepted(event.target.checked)}
        />
        {t('browser.scan.risk.accept')}
      </label>
      <div className="actions">
        <button className="button primary" disabled={!accepted} onClick={onAccept}>
          {t('browser.scan.start')}
        </button>
        <button className="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </>
  );
}
