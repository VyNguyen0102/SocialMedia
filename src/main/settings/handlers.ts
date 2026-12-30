import type { IpcHandlers } from '../ipc/register';
import { toIpcResult } from '../ipc/result';
import type { SettingsRepository } from './repository';

export function createSettingsHandlers(settings: SettingsRepository): IpcHandlers {
  return {
    'settings:get': (_event, request) => toIpcResult(() => settings.get(request.key)),
    'settings:set': (_event, request) =>
      toIpcResult(() => settings.set(request.key, request.value)),
  };
}
