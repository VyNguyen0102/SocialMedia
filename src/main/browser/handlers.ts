import type { IpcHandlers } from '../ipc/register';
import { toIpcResult } from '../ipc/result';
import type { BrowserService } from './service';

export function createBrowserHandlers(browser: BrowserService): IpcHandlers {
  return {
    'browser:get': () => toIpcResult(() => browser.getInfo()),
    'browser:open': (_event, { id }) => toIpcResult(() => browser.open(id)),
    'browser:activate': (_event, { id }) => toIpcResult(() => browser.activate(id)),
    'browser:close': (_event, { id }) => toIpcResult(() => browser.close(id)),
    'browser:setLayout': (_event, { layout }) => toIpcResult(() => browser.setLayout(layout)),
    'browser:run': (_event, { id, action }) => toIpcResult(() => browser.run(id, action)),
    'browser:navigate': (_event, { id, address }) =>
      toIpcResult(() => browser.navigate(id, address)),
    'browser:setBounds': (_event, panes) => toIpcResult(() => browser.setBounds(panes)),
  };
}
