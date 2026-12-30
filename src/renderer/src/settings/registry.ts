import type { ComponentType } from 'react';
import type { MessageKey } from '../../../shared/i18n';

export interface SettingsSection {
  /** Route name: #/settings/<id> */
  id: string;
  labelKey: MessageKey;
  order: number;
  component: ComponentType;
}

const sections = new Map<string, SettingsSection>();

/** Adds a section to the Settings page. Registering the same id again replaces it. */
export function registerSettingsSection(section: SettingsSection): void {
  sections.set(section.id, section);
}

export function getSettingsSections(): SettingsSection[] {
  return [...sections.values()].sort((a, b) => a.order - b.order);
}
