import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { Fetcher } from './fetcher';
import type { Scanner } from './scanner';

export function createCollectHandlers(scanner: Scanner, fetcher: Fetcher): IpcHandlers {
  return {
    'collect:get': () => toIpcResult(() => scanner.get()),
    'collect:start': (_event, { accountId, percent, max }) =>
      toIpcResultAsync(() => scanner.start(accountId, { percent, max })),
    'collect:run': (_event, { action }) => toIpcResultAsync(() => scanner.run(action)),
    'collect:getFetch': () => toIpcResult(() => fetcher.get()),
    'collect:fetch': () => toIpcResult(() => fetcher.start()),
    'collect:retryFetch': (_event, { accountId }) => toIpcResult(() => fetcher.retry(accountId)),
    'collect:runFetch': (_event, { action }) => toIpcResult(() => fetcher.run(action)),
    'collect:bookmarks': () => toIpcResult(() => fetcher.bookmarkStates()),
  };
}
