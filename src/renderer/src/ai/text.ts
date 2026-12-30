import type { TFunction } from 'i18next';
import type { AiFailure } from '../../../shared/ai/types';

/** Text for a failed request to a provider. */
export function failureText(t: TFunction, failure: AiFailure, url = ''): string {
  const { code, status = 0, detail } = failure;
  return t(`ai.error.${code}`, { status, detail, url });
}
