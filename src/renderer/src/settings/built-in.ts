import { AiSection } from './AiSection';
import { BackupSection } from './BackupSection';
import { BrowserSection } from './BrowserSection';
import { FacebookSection } from './FacebookSection';
import { GeneralSection } from './GeneralSection';
import { LogsSection } from './LogsSection';
import { NotificationsSection } from './NotificationsSection';
import { PromptsSection } from './PromptsSection';
import { ThreadsSection } from './ThreadsSection';
import { AboutSection } from './AboutSection';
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
    id: 'threads',
    labelKey: 'threads.title',
    order: 11,
    component: ThreadsSection,
  });
  registerSettingsSection({
    id: 'ai',
    labelKey: 'settings.ai.title',
    order: 15,
    component: AiSection,
  });
  registerSettingsSection({
    id: 'prompts',
    labelKey: 'prompts.title',
    order: 16,
    component: PromptsSection,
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
    id: 'backup',
    labelKey: 'backup.title',
    order: 80,
    component: BackupSection,
  });
  registerSettingsSection({
    id: 'logs',
    labelKey: 'settings.logs.title',
    order: 90,
    component: LogsSection,
  });
  registerSettingsSection({
    id: 'about',
    labelKey: 'update.about',
    order: 100,
    component: AboutSection,
  });
}
