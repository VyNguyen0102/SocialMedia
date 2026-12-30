import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, useParams } from 'react-router-dom';
import { getSettingsSections } from './registry';

export function SettingsPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { sectionId } = useParams();
  const sections = getSettingsSections();
  const active = sections.find((section) => section.id === sectionId);
  if (!active) return <Navigate to="/settings/general" replace />;

  const Section = active.component;
  return (
    <>
      <h1>{t('nav.settings')}</h1>
      <div className="settings">
        <nav aria-label="Settings">
          {sections.map(({ id, labelKey }) => (
            <NavLink key={id} to={`/settings/${id}`} className="nav-item">
              {t(labelKey)}
            </NavLink>
          ))}
        </nav>
        <section className="settings-body">
          <Section />
        </section>
      </div>
    </>
  );
}
