import { BrowserSection } from './BrowserSection';
import { FacebookSection } from './FacebookSection';
import { GeneralSection } from './GeneralSection';
import { LogsSection } from './LogsSection';
import { NotificationsSection } from './NotificationsSection';
import { registerSettingsSection } from './registry';

export function registerBuiltInSettingsSections(): void {
  registerSettingsSection({
    id: 'general',
    labelKey: 'settings.general.title',
    order: 0,
    component: GeneralSection,
  });
  registerSettingsSection({
    id: 'facebook',
    labelKey: 'settings.facebook.title',
    order: 10,
    component: FacebookSection,
  });
  registerSettingsSection({
    id: 'browser',
    labelKey: 'settings.browser.title',
    order: 20,
    component: BrowserSection,
  });
  registerSettingsSection({
    id: 'notifications',
    labelKey: 'settings.telegram.title',
    order: 30,
    component: NotificationsSection,
  });
  registerSettingsSection({
    id: 'logs',
    labelKey: 'settings.logs.title',
    order: 90,
    component: LogsSection,
  });
}
