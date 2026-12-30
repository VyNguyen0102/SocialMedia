import type { IpcHandlers } from '../ipc/register';
import { toIpcResultAsync } from '../ipc/result';
import type { TelegramNotifier } from './telegram';

export function createNotifyHandlers(telegram: TelegramNotifier): IpcHandlers {
  return { 'telegram:test': () => toIpcResultAsync(() => telegram.sendTest()) };
}
