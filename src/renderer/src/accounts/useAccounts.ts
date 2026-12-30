import type { AccountsData } from '../../../shared/accounts/types';
import { useLiveData } from '../useLiveData';

export function useAccounts(): AccountsData | null {
  return useLiveData('accounts:list', 'accounts:changed');
}
