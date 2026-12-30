import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { call } from '../ipc';
import { useLiveData } from '../useLiveData';

/** Shown on every page while the scheduler needs the user. */
export function SchedulerBanner(): React.JSX.Element | null {
  const { t } = useTranslation();
  const info = useLiveData('scheduler:get', 'posts:changed');
  if (!info || (!info.paused && info.overdue.length === 0 && info.due.length === 0)) return null;
  return (
    <div className="banner" role="status">
      {info.paused && (
        <>
          <span>{t('scheduler.paused')}</span>
          <button
            className="link"
            onClick={() => void call('scheduler:setPaused', { paused: false })}
          >
            {t('scheduler.resume')}
          </button>
        </>
      )}
      {info.due.length > 0 && (
        <Link to="/posts/waiting">{t('scheduler.due', { count: info.due.length })}</Link>
      )}
      {info.overdue.length > 0 && (
        <Link to="/posts/waiting">{t('scheduler.overdue', { count: info.overdue.length })}</Link>
      )}
    </div>
  );
}
