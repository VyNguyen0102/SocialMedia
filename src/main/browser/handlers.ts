import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { PagePosts } from '../../shared/browser/page-posts';
import type { BookmarksRepository } from './bookmarks';
import type { BrowserService } from './service';

export interface BrowserHandlerDeps {
  browser: BrowserService;
  bookmarks: BookmarksRepository;
  readPosts: (accountId: string) => Promise<PagePosts>;
  showWholePost: (accountId: string, element: number, start: string) => Promise<boolean>;
  onChanged: () => void;
}

export function createBrowserHandlers(deps: BrowserHandlerDeps): IpcHandlers {
  const { browser, bookmarks, readPosts, showWholePost, onChanged } = deps;
  const change = (run: () => void) =>
    toIpcResult(() => {
      run();
      onChanged();
    });
  return {
    'browser:readPosts': (_event, { id }) => toIpcResultAsync(() => readPosts(id)),
    'browser:showWholePost': (_event, { id, element, start }) =>
      toIpcResultAsync(() => showWholePost(id, element, start)),
    'bookmarks:list': () => toIpcResult(() => bookmarks.list()),
    'bookmarks:save': (_event, bookmark) => change(() => bookmarks.save(bookmark)),
    'bookmarks:delete': (_event, { id }) => change(() => bookmarks.delete(id)),
    'browser:get': () => toIpcResult(() => browser.getInfo()),
    'browser:open': (_event, { id }) => toIpcResult(() => browser.open(id)),
    'browser:activate': (_event, { id }) => toIpcResult(() => browser.activate(id)),
    'browser:close': (_event, { id }) => toIpcResult(() => browser.close(id)),
    'browser:setLayout': (_event, { layout }) => toIpcResult(() => browser.setLayout(layout)),
    'browser:run': (_event, { id, action }) => toIpcResult(() => browser.run(id, action)),
    'browser:navigate': (_event, { id, address }) =>
      toIpcResult(() => browser.navigate(id, address)),
    'browser:setBounds': (_event, panes) => toIpcResult(() => browser.setBounds(panes)),
    'browser:setNoteOpen': (_event, { open }) => toIpcResult(() => browser.setNoteOpen(open)),
  };
}
