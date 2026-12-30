import { useTranslation } from 'react-i18next';
import type { UiLanguage } from '../../../shared/settings/schema';

// Each language is written in itself, so it can be found from any language.
const LANGUAGES: [UiLanguage, string][] = [
  ['en', 'English'],
  ['vi', 'Tiếng Việt'],
];

export function GeneralSection(): React.JSX.Element {
  const { t, i18n } = useTranslation();

  const choose = async (language: UiLanguage): Promise<void> => {
    await window.api.settings.set('ui.language', language);
    await i18n.changeLanguage(language);
  };

  return (
    <fieldset className="field">
      <legend>{t('settings.general.language')}</legend>
      <div className="segmented">
        {LANGUAGES.map(([language, label]) => (
          <label key={language}>
            <input
              type="radio"
              name="language"
              checked={i18n.language === language}
              onChange={() => void choose(language)}
            />
            {label}
          </label>
        ))}
      </div>
      <p className="muted">{t('settings.general.languageHint')}</p>
    </fieldset>
  );
}
