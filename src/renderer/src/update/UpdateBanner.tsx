import { useTranslation } from 'react-i18next';
import { call } from '../ipc';
import { useLiveData } from '../useLiveData';

/** Shown on every page when there is a newer version. */
export function UpdateBanner(): React.JSX.Element | null {
  const { t } = useTranslation();
  const state = useLiveData('update:get', 'update:changed');
  if (!state?.banner) return null;
  const { banner, version, restart } = state;
  return (
    <div className="banner update" role="status">
      <span>{t(`update.${banner}`, { version })}</span>
      <button
        className="link"
        disabled={restart === 'waiting'}
        onClick={() => void call('update:apply')}
      >
        {banner === 'available' ? t('update.download') : t('update.restart')}
      </button>
      {restart !== null && <span>{t(`update.${restart}`)}</span>}
      <button className="link" onClick={() => void call('update:dismiss')}>
        {t('update.later')}
      </button>
    </div>
  );
}
