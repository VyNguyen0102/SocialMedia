import type { TFunction } from 'i18next';
import { MAIN_LABELS, type LabelName } from './analysis';

/** The label itself, or one of its values. */
export function labelText(t: TFunction, name: LabelName, value: string | null): string {
  // The two later triggers have the values of the first one.
  const group = value !== null && name.startsWith('psych_') ? 'psych_triggers' : name;
  return t(`samples.label.${group}.${value ?? 'title'}` as 'samples.label.funnel_stage.title');
}

/** One sentence about a value; empty for the labels that need none. */
export function labelHelp(t: TFunction, name: LabelName, value: string): string {
  if (!(MAIN_LABELS as readonly string[]).includes(name)) return '';
  return t(`samples.labelHelp.${name}.${value}` as 'samples.labelHelp.funnel_stage.TOFU');
}

/** For prompts. */
export const describeLabel =
  (t: TFunction) =>
  (name: LabelName, value: string | null): string => {
    const help = value === null ? '' : labelHelp(t, name, value);
    return labelText(t, name, value) + (help && `: ${help}`);
  };
