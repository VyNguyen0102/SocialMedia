import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { HashRouter } from 'react-router-dom';
import { createI18n } from '../../shared/i18n';
import { App } from './App';
import { NoteOverlay } from './browser/NoteOverlay';
import { logUnhandledErrors } from './log-errors';
import { registerBuiltInSettingsSections } from './settings/built-in';
import './styles.css';

/** Loads the language and start page before the first render, so neither flashes. */
async function start(): Promise<void> {
  const [language, section, version] = await Promise.all([
    window.api.settings.get('ui.language'),
    window.api.settings.get('ui.lastSection'),
    window.api.app.getVersion(),
  ]);

  const html = document.documentElement;
  html.lang = language;
  html.dataset['initialLang'] = language;
  const i18n = createI18n({ lng: language });
  i18n.on('languageChanged', (next) => (html.lang = next));

  registerBuiltInSettingsSections();
  if (!window.location.hash) window.location.hash = `#/${section}`;

  const container = document.getElementById('root');
  if (!container) throw new Error('Root element #root not found');
  createRoot(container).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        {window.location.hash === '#/note' ? (
          <NoteOverlay />
        ) : (
          <HashRouter>
            <App version={version} />
          </HashRouter>
        )}
      </I18nextProvider>
    </StrictMode>,
  );
}

logUnhandledErrors();
void start();
