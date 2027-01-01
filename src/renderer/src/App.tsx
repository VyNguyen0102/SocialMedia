import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { isSection, SECTIONS } from '../../shared/sections';
import { AccountsPage } from './accounts/AccountsPage';
import { BrowserPage } from './browser/BrowserPage';
import { CalendarPage } from './calendar/CalendarPage';
import { Icon } from './components/Icon';
import { ConnectPage } from './connect/ConnectPage';
import { JobsLink } from './jobs/JobsLink';
import { JobsPage } from './jobs/JobsPage';
import { ImportPage } from './import/ImportPage';
import { MakerPage } from './maker/MakerPage';
import { MediaPage } from './media/MediaPage';
import { PostEditorPage } from './posts/PostEditorPage';
import { PostsPage } from './posts/PostsPage';
import { StatusPage } from './posts/StatusPage';
import { SampleEditorPage } from './samples/SampleEditorPage';
import { SampleImportPage } from './samples/SampleImportPage';
import { SamplesPage } from './samples/SamplesPage';
import { SchedulerBanner } from './scheduler/SchedulerBanner';
import { WaitingPage } from './scheduler/WaitingPage';
import { StatsPage } from './stats/StatsPage';
import { UpdateBanner } from './update/UpdateBanner';
import { SettingsPage } from './settings/SettingsPage';

export function App({ version }: { version: string }): React.JSX.Element {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const section = useLocation().pathname.split('/')[1];

  useEffect(() => {
    if (isSection(section)) void window.api.settings.set('ui.lastSection', section);
  }, [section]);

  useEffect(() => window.api.on('app:navigate', ({ path }) => void navigate(path)), [navigate]);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">Social Media Manager</div>
        <nav aria-label="Main">
          {SECTIONS.map((id) => (
            <NavLink key={id} to={`/${id}`} className="nav-item">
              <Icon name={id} />
              {t(`nav.${id}`)}
            </NavLink>
          ))}
          <JobsLink />
        </nav>
        <NavLink to="/connect" className="nav-item connect-link">
          <Icon name="connect" />
          {t('mcp.link')}
        </NavLink>
        <p className="version" data-testid="app-version">
          {t('app.version', { version })}
        </p>
      </aside>
      <div className="main-column">
        <UpdateBanner />
        <SchedulerBanner />
        <main className="content">
          <Routes>
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/accounts/browser" element={<BrowserPage />} />
            <Route path="/posts" element={<PostsPage />} />
            <Route path="/posts/status" element={<StatusPage />} />
            <Route path="/posts/stats" element={<StatsPage />} />
            <Route path="/posts/waiting" element={<WaitingPage />} />
            <Route path="/posts/import" element={<ImportPage />} />
            <Route path="/posts/maker" element={<MakerPage />} />
            <Route path="/posts/samples" element={<SamplesPage />} />
            <Route path="/posts/samples/import" element={<SampleImportPage />} />
            <Route path="/posts/samples/:sampleId" element={<SampleEditorPage />} />
            <Route path="/posts/:postId" element={<PostEditorPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/media" element={<MediaPage />} />
            <Route path="/connect" element={<ConnectPage />} />
            <Route path="/jobs" element={<JobsPage />} />
            <Route path="/settings/:sectionId?" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/accounts" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
