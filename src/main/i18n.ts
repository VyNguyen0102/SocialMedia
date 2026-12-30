import type { TFunction } from 'i18next';
import { createI18n } from '../shared/i18n';
import type { UiLanguage } from '../shared/settings/schema';
import type { SettingsRepository } from './settings/repository';

/** Translations for tray menus, notifications and native dialogs. */
export interface MainI18n {
  getLanguage(): UiLanguage;
  t: TFunction;
  /** Returns the unsubscribe function. */
  onLanguageChanged(listener: (language: UiLanguage) => void): () => void;
}

export function createMainI18n(settings: SettingsRepository): MainI18n {
  let language = settings.get('ui.language');
  const i18n = createI18n({ lng: language });
  const listeners = new Set<(language: UiLanguage) => void>();

  settings.onChange((key) => {
    if (key !== 'ui.language') return;
    const next = settings.get('ui.language');
    if (next === language) return;
    language = next;
    void i18n.changeLanguage(next);
    for (const listener of listeners) listener(next);
  });

  return {
    getLanguage: () => language,
    t: i18n.t,
    onLanguageChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
