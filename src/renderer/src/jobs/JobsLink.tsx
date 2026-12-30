import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { isActive } from '../../../shared/ai/videos';
import { Icon } from '../components/Icon';
import { useLiveData } from '../useLiveData';

/** Appears in the sidebar after the first video job. */
export function JobsLink(): React.JSX.Element | null {
  const { t } = useTranslation();
  const jobs = useLiveData('jobs:list', 'jobs:changed') ?? [];
  if (jobs.length === 0) return null;
  const active = jobs.filter(isActive).length;
  return (
    <NavLink to="/jobs" className="nav-item">
      <Icon name="jobs" />
      {t('jobs.title')}
      {active > 0 && (
        <span className="nav-count" aria-label={t('jobs.active', { count: active })}>
          {active}
        </span>
      )}
    </NavLink>
  );
}
