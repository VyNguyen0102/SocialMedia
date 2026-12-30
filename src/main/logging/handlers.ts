import { LOG_LEVELS } from '../../shared/logging/types';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResultAsync } from '../ipc/result';
import type { AppLogger } from './logger';
import { readLogs } from './reader';

export function createLogHandlers(
  folder: string,
  logger: AppLogger,
  /** Resolves to an error text, or '' if it worked. */
  openPath: (path: string) => Promise<string>,
): IpcHandlers {
  return {
    'logs:write': (_event, { level, message }) => {
      if (LOG_LEVELS.includes(level)) logger[level](`[renderer] ${message}`);
    },
    'logs:read': (_event, { level }) => toIpcResultAsync(() => readLogs(folder, level)),
    'logs:openFolder': () => toIpcResultAsync(() => openPath(folder)),
  };
}
