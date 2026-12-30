import type { IpcHandlers } from '../ipc/register';
import { toIpcResultAsync } from '../ipc/result';
import type { BackupService } from './service';

export interface BackupHandlerDeps {
  service: BackupService;
  /** These two return null if the user cancels. */
  chooseTarget: (name: string) => Promise<string | null>;
  chooseFile: () => Promise<string | null>;
  restart: () => void;
}

export function createBackupHandlers(deps: BackupHandlerDeps): IpcHandlers {
  const { service, chooseTarget, chooseFile, restart } = deps;
  return {
    'backup:export': (_event, { password }) =>
      toIpcResultAsync(async () => {
        const day = new Date().toISOString().slice(0, 10);
        const target = await chooseTarget(`social-media-${day}.smmbackup`);
        return target === null ? null : service.export(target, password);
      }),
    'backup:open': () =>
      toIpcResultAsync(async () => {
        const path = await chooseFile();
        return path === null ? null : service.open(path);
      }),
    'backup:close': () => toIpcResultAsync(() => service.close()),
    'backup:restore': (_event, { id, password }) =>
      toIpcResultAsync(async () => {
        await service.restore(id, password);
        // After the answer reached the window.
        setTimeout(restart, 200);
      }),
  };
}
