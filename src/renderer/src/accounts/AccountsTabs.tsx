import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';

export function AccountsTabs(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <nav className="page-tabs" aria-label={t('nav.accounts')}>
      <NavLink className="nav-item" to="/accounts" end>
        {t('accounts.list')}
      </NavLink>
      <NavLink className="nav-item" to="/accounts/browser">
        {t('browser.title')}
      </NavLink>
    </nav>
  );
}
