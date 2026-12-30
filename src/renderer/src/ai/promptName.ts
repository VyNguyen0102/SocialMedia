import type { TFunction } from 'i18next';
import type { PromptTemplate } from '../../../shared/ai/prompts';

export function promptName(t: TFunction, { id, kind, name }: PromptTemplate): string {
  if (name !== '') return name;
  const language = id.endsWith('.vi') ? 'vi' : 'en';
  return `${t(`prompts.kind.${kind}`)} (${t(`prompts.language.${language}`)})`;
}
