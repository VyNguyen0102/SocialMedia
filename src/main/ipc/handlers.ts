import type { IpcHandlers } from './register';

export interface AppInfo {
  getVersion(): string;
}

export function createAppHandlers(app: AppInfo): IpcHandlers {
  return {
    'app:getVersion': () => app.getVersion(),
  };
}
