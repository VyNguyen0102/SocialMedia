import { isIdList } from '../collect/fetch';
import { isTabsState, NO_TABS, type TabsState } from '../browser/tabs';
import { DEFAULT_CLICHES, isClicheList } from '../maker/check';
import { DEFAULT_RESULT_RULES, isResultRules, type ResultRules } from '../samples/result';
import { isSection, type Section } from '../sections';

/**
 * Typed schema for all app settings. Later features add their keys here.
 * Never add tokens, API keys or passwords: those belong to the secret store.
 */
export interface SettingsContext {
  osLocale: string;
}

export interface SettingDefinition<T> {
  validate(value: unknown): value is T;
  default: T | ((context: SettingsContext) => T);
}

export type UiLanguage = 'en' | 'vi';

/** Setting key -> value type. */
export interface SettingValues {
  'ui.language': UiLanguage;
  /** Section shown on the next start. */
  'ui.lastSection': Section;
  /** Meta App ID; empty until the user enters one. */
  'facebook.appId': string;
  /** Graph API version like 'v26.0'; empty means the built-in default. */
  'facebook.graphVersion': string;
  /** Threads App ID; not the Meta App ID. */
  'threads.appId': string;
  /** One of the redirect addresses that the user saved in the Meta app. */
  'threads.redirectUri': string;
  /** Open tabs of the account browser. */
  'browser.tabs': TabsState;
  'scheduler.paused': boolean;
  /** The user knows that closing the window does not quit the app. */
  'ui.trayNoticeShown': boolean;
  'telegram.enabled': boolean;
  'telegram.chatId': string;
  /** Empty means the system's proxy. */
  'telegram.proxyUrl': string;
  /** When a sample post counts as a winner. */
  'samples.resultRules': ResultRules;
  /** The user knows that scanning can get an account blocked. */
  'collect.riskAccepted': boolean;
  /** Ids of accounts and bookmarks that are left out when new posts are read. */
  'collect.excluded': string[];
  /** AI apps on this computer can use the app. */
  'mcp.enabled': boolean;
  /** They can also plan posts. */
  'mcp.canSchedule': boolean;
  /** Words that a new post should not have. */
  'maker.cliches': string[];
}

export type SettingKey = keyof SettingValues;
export type SettingValue<K extends SettingKey> = SettingValues[K];

/** A set request whose value type matches its key. */
export type SettingSetRequest = {
  [K in SettingKey]: { key: K; value: SettingValue<K> };
}[SettingKey];

/** Accepts text of the given form, or empty text. */
function matches(pattern: RegExp): (value: unknown) => value is string {
  return (value): value is string =>
    typeof value === 'string' && (value === '' || pattern.test(value));
}

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

export const SETTINGS_SCHEMA: { [K in SettingKey]: SettingDefinition<SettingValue<K>> } = {
  'ui.language': {
    validate: (value): value is UiLanguage => value === 'en' || value === 'vi',
    default: ({ osLocale }) => (osLocale.toLowerCase().startsWith('vi') ? 'vi' : 'en'),
  },
  'ui.lastSection': { validate: isSection, default: 'accounts' },
  'facebook.appId': { validate: matches(/^\d{5,20}$/), default: '' },
  'facebook.graphVersion': { validate: matches(/^v\d{2}\.\d$/), default: '' },
  'threads.appId': { validate: matches(/^\d{5,20}$/), default: '' },
  'threads.redirectUri': { validate: matches(/^https:\/\/[^\s?#]+$/), default: '' },
  'browser.tabs': { validate: isTabsState, default: NO_TABS },
  'scheduler.paused': { validate: isBoolean, default: false },
  'ui.trayNoticeShown': { validate: isBoolean, default: false },
  'telegram.enabled': { validate: isBoolean, default: false },
  'telegram.chatId': { validate: matches(/^(-?\d{1,20}|@\w{5,32})$/), default: '' },
  'telegram.proxyUrl': {
    validate: matches(/^(https?|socks5):\/\/[^\s/@]+:\d{1,5}$/),
    default: '',
  },
  'samples.resultRules': { validate: isResultRules, default: DEFAULT_RESULT_RULES },
  'collect.riskAccepted': { validate: isBoolean, default: false },
  'collect.excluded': { validate: isIdList, default: [] },
  'mcp.enabled': { validate: isBoolean, default: false },
  'mcp.canSchedule': { validate: isBoolean, default: true },
  'maker.cliches': { validate: isClicheList, default: DEFAULT_CLICHES },
};

export function isSettingKey(key: unknown): key is SettingKey {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(SETTINGS_SCHEMA, key);
}
