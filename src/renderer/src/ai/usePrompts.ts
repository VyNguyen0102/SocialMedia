import type { PromptTemplate } from '../../../shared/ai/prompts';
import { useLiveData } from '../useLiveData';

export function usePrompts(): PromptTemplate[] | null {
  return useLiveData('prompts:list', 'prompts:changed');
}
