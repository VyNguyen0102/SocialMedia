import { useCallback } from 'react';
import type { AiKind, AiProvider } from '../../../shared/ai/types';
import { call } from '../ipc';
import { useLiveQuery } from '../useLiveQuery';

/** Providers of a kind, oldest first; null until loaded. */
export function useProviders(kind: AiKind): AiProvider[] | null {
  return useLiveQuery(
    useCallback(() => call('ai:list', { kind }), [kind]),
    'ai:changed',
  );
}
