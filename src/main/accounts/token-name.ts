import type { Account } from '../../shared/accounts/types';

const PREFIXES = { facebook: 'fb.page', instagram: 'ig.user', threads: 'threads.user' } as const;

/** Name of the secret that an account needs to post through an official API. */
export function tokenName({
  platform,
  externalId,
}: Pick<Account, 'platform' | 'externalId'>): string {
  return `${PREFIXES[platform]}.${externalId ?? ''}`;
}
