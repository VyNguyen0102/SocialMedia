import i18next, { type i18n, type ParseKeys, type Resource } from 'i18next';
import type { UiLanguage } from '../settings/schema';
import en from './en.json';
import vi from './vi.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
  }
}

/** A key that exists in the catalogs; checked by the compiler. */
export type MessageKey = ParseKeys;

export const catalogs = { en: { translation: en }, vi: { translation: vi } };

/** Used by the renderer, the main process and tests. Ready to use when it returns. */
export function createI18n(options: { lng: UiLanguage; resources?: Resource }): i18n {
  const instance = i18next.createInstance();
  void instance.init({
    lng: options.lng,
    resources: options.resources ?? catalogs,
    fallbackLng: 'en',
    returnEmptyString: false,
    returnNull: false,
    initAsync: false,
    interpolation: { escapeValue: false }, // React escapes; main uses plain text.
  });
  return instance;
}
