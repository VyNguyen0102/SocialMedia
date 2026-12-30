import type { IpcHandlers } from '../ipc/register';
import { toIpcResultAsync } from '../ipc/result';
import type { ThreadsConnect } from './connect';

export function createThreadsHandlers(
  threads: ThreadsConnect,
  onAccountsChanged: () => void,
): IpcHandlers {
  return {
    'threads:connect': (_event, { accountId, differentAccount }) =>
      toIpcResultAsync(async () => {
        const result = await threads.connect(accountId, differentAccount);
        onAccountsChanged();
        return result;
      }),
  };
}
