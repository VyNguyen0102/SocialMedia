import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { AssistedService } from './service';

export function createAssistedHandlers(
  assisted: AssistedService,
  openSelectorFolder: () => Promise<string>,
): IpcHandlers {
  return {
    'assisted:list': () => toIpcResult(() => assisted.list()),
    'assisted:start': (_event, { id }) => toIpcResult(() => assisted.start(id)),
    'assisted:finish': (_event, { id, outcome }) => toIpcResult(() => assisted.finish(id, outcome)),
    'assisted:openSelectorFolder': () => toIpcResultAsync(openSelectorFolder),
  };
}
