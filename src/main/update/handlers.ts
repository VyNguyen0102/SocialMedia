import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { UpdateService } from './service';

export function createUpdateHandlers(service: UpdateService): IpcHandlers {
  return {
    'update:get': () => toIpcResult(() => service.getState()),
    'update:check': () => toIpcResultAsync(() => service.check()),
    'update:apply': () => toIpcResultAsync(() => service.apply()),
    'update:dismiss': () => toIpcResult(() => service.dismiss()),
  };
}
