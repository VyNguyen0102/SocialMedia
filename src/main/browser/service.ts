import {
  session,
  WebContentsView,
  type BrowserWindow,
  type Input,
  type WebContents,
} from 'electron';
import type { Account, Platform } from '../../shared/accounts/types';
import {
  activateTab,
  closeTab,
  openTab,
  parseAddress,
  setLayout,
  setTabUrl,
  type BrowserAction,
  type BrowserInfo,
  type Layout,
  type PaneBounds,
  type TabsState,
} from '../../shared/browser/tabs';
import type { AccountsRepository } from '../accounts/repository';
import { isWebUrl, restrictToWeb } from '../accounts/web-page';
import { CodedError } from '../ipc/result';
import type { SettingsRepository } from '../settings/repository';
import { createNoteOverlay, type NoteOverlayDeps } from './note-overlay';

export interface BrowserService {
  /** Shows the tabs in this window until it closes. */
  attach(win: BrowserWindow): void;
  getInfo(): BrowserInfo;
  open(accountId: string): void;
  activate(accountId: string): void;
  close(accountId: string): void;
  /** Opens the tab, loads the website's first page and returns the tab's contents. */
  openHome(accountId: string): Promise<WebContents>;
  /** Opens the address in the account's tab. */
  openPage(accountId: string, url: string): Promise<void>;
  /** The user can see the account's page. */
  isShown(accountId: string): boolean;
  /** The open page of an account, or null. */
  contentsOf(accountId: string): WebContents | null;
  setLayout(layout: Layout): void;
  run(accountId: string, action: BrowserAction): void;
  navigate(accountId: string, address: string): void;
  /** Places the visible tabs. An empty list hides all of them. */
  setBounds(panes: PaneBounds[]): void;
  /** Makes room for the note editor over the page, or only for its button. */
  setNoteOpen(open: boolean): void;
  /** The page with the note button, or null. */
  noteContents(): WebContents | null;
  /** Writes the cookies of the open tabs to disk. */
  flush(): Promise<void>;
}

export interface BrowserServiceDeps {
  accounts: AccountsRepository;
  settings: SettingsRepository;
  /** First page of a new tab. */
  homeUrl: (platform: Platform) => string;
  /** The account's proxy refused the saved login. */
  hasProxyProblem: (accountId: string) => boolean;
  loadApp: NoteOverlayDeps['loadApp'];
  onChanged: () => void;
  /** The user closed a tab. */
  onClosed: (accountId: string) => void;
}

const ALLOWED_PERMISSIONS = ['fullscreen', 'clipboard-sanitized-write'];

/** Cmd+1..9 on macOS, Ctrl+1..9 elsewhere: the index of the tab, or null. */
export function tabShortcut(
  { type, key, meta, control, alt, shift }: Omit<Input, 'modifiers'>,
  platform: NodeJS.Platform,
): number | null {
  const [mod, other] = platform === 'darwin' ? [meta, control] : [control, meta];
  if (type !== 'keyDown' || !mod || other || alt || shift || !/^[1-9]$/.test(key)) return null;
  return Number(key) - 1;
}

/** One web view per account, inside the account's own session. */
export function createBrowserService(deps: BrowserServiceDeps): BrowserService {
  const { accounts, settings, homeUrl, onChanged, onClosed } = deps;
  const views = new Map<string, WebContentsView>();
  let window: BrowserWindow | null = null;
  let onScreen = false;
  let visible: PaneBounds[] = [];

  const personal = (id: string): (Account & { partition: string }) | undefined => {
    const account = accounts.list().find((item) => item.id === id);
    return account && account.partition !== null
      ? { ...account, partition: account.partition }
      : undefined;
  };

  const stored = settings.get('browser.tabs');
  let state = stored.tabs
    .filter(({ accountId, url }) => !personal(accountId) || !isWebUrl(url))
    .reduce((result, { accountId }) => closeTab(result, accountId), stored);

  const update = (next: TabsState): void => {
    if (next === state) return;
    state = next;
    settings.set('browser.tabs', state);
    showNote();
    onChanged();
  };
  const activate = (accountId: string): void => {
    update(activateTab(state, accountId));
    views.get(accountId)?.webContents.focus();
  };
  const homeOf = (accountId: string): string =>
    homeUrl(personal(accountId)?.platform ?? 'facebook');
  const urlOf = (accountId: string): string =>
    state.tabs.find((tab) => tab.accountId === accountId)?.url ?? homeOf(accountId);

  const onInput = (event: { preventDefault(): void }, input: Input): void => {
    const index = onScreen ? tabShortcut(input, process.platform) : null;
    const tab = index === null ? undefined : state.tabs[index];
    if (!tab) return;
    event.preventDefault();
    activate(tab.accountId);
  };

  const note = createNoteOverlay({
    loadApp: deps.loadApp,
    getLanguage: () => settings.get('ui.language'),
    onCreated: (contents) => contents.on('before-input-event', onInput),
  });
  /** Keeps the note button over the active page. */
  const showNote = (): void => {
    if (!window || visible.length === 0) return note.hide();
    // Without a pane the active tab was just opened, and its place comes next.
    const pane = visible.find(({ accountId }) => accountId === state.active);
    if (pane) note.show(window, pane);
  };

  const createView = (accountId: string, partition: string): WebContentsView => {
    const accountSession = session.fromPartition(partition);
    accountSession.setPermissionRequestHandler((_contents, permission, allow) =>
      allow(ALLOWED_PERMISSIONS.includes(permission)),
    );
    accountSession.setPermissionCheckHandler((_contents, permission) =>
      ALLOWED_PERMISSIONS.includes(permission),
    );
    const view = new WebContentsView({
      webPreferences: { partition, nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    views.set(accountId, view);
    const contents = view.webContents;
    const onNavigate = (): void => {
      // The error page is a data: URL; the tab keeps the address that failed.
      if (isWebUrl(contents.getURL())) update(setTabUrl(state, accountId, contents.getURL()));
    };
    restrictToWeb(contents, () => urlOf(accountId));
    contents.on('did-navigate', onNavigate);
    contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (isMainFrame) onNavigate();
    });
    contents.on('page-title-updated', () => onChanged());
    contents.on('before-input-event', onInput);
    contents.on('focus', () => {
      // The user clicked into this pane.
      if (onScreen && state.panes.includes(accountId) && state.active !== accountId) {
        update(activateTab(state, accountId));
      }
    });
    void contents.loadURL(urlOf(accountId)).catch(() => undefined);
    return view;
  };

  /** The account's view, created if needed. It stays hidden until it gets a place. */
  const ensureView = (accountId: string): WebContentsView | null => {
    const existing = views.get(accountId);
    if (existing) return existing;
    const account = personal(accountId);
    if (!account || !window) return null;
    const view = createView(accountId, account.partition);
    window.contentView.addChildView(view);
    return view;
  };

  const load = async (accountId: string, url: string): Promise<WebContents> => {
    update(openTab(state, accountId, url));
    const contents = ensureView(accountId)?.webContents;
    if (!contents) throw new CodedError('NOT_FOUND', 'Personal account not found');
    await contents.loadURL(url).catch(() => undefined);
    return contents;
  };

  const destroyView = (accountId: string): void => {
    const view = views.get(accountId);
    if (!view) return;
    views.delete(accountId);
    if (window && !window.isDestroyed()) window.contentView.removeChildView(view);
    view.webContents.close();
  };

  return {
    attach(win) {
      window = win;
      win.webContents.on('before-input-event', onInput);
      win.on('closed', () => {
        // Views outlive their window unless they are closed.
        window = null;
        onScreen = false;
        visible = [];
        note.destroy();
        for (const accountId of [...views.keys()]) destroyView(accountId);
      });
    },

    getInfo: () => ({
      ...state,
      tabs: state.tabs.map((tab) => {
        const contents = views.get(tab.accountId)?.webContents;
        const history = contents?.navigationHistory;
        return {
          ...tab,
          title: contents?.getTitle() ?? '',
          canGoBack: history?.canGoBack() ?? false,
          canGoForward: history?.canGoForward() ?? false,
          proxyProblem: deps.hasProxyProblem(tab.accountId),
        };
      }),
    }),

    open(accountId) {
      if (!personal(accountId)) throw new CodedError('NOT_FOUND', 'Personal account not found');
      update(openTab(state, accountId, homeOf(accountId)));
    },
    activate,
    close(accountId) {
      if (state.tabs.every((tab) => tab.accountId !== accountId)) return;
      destroyView(accountId);
      update(closeTab(state, accountId));
      onClosed(accountId);
    },
    async openHome(accountId) {
      return load(accountId, homeOf(accountId));
    },
    async openPage(accountId, url) {
      await load(accountId, url);
    },
    isShown: (accountId) =>
      window !== null &&
      window.isVisible() &&
      !window.isMinimized() &&
      visible.some((pane) => pane.accountId === accountId),
    contentsOf: (accountId) => views.get(accountId)?.webContents ?? null,
    setLayout: (layout) => update(setLayout(state, layout)),

    run(accountId, action) {
      const contents = views.get(accountId)?.webContents;
      if (!contents) return;
      if (action === 'back') contents.navigationHistory.goBack();
      else if (action === 'forward') contents.navigationHistory.goForward();
      else if (isWebUrl(contents.getURL())) contents.reload();
      else void contents.loadURL(urlOf(accountId)).catch(() => undefined);
    },
    navigate(accountId, address) {
      const url = parseAddress(address);
      if (url === null) throw new CodedError('INVALID_ADDRESS', 'Not a web address');
      void views
        .get(accountId)
        ?.webContents.loadURL(url)
        .catch(() => undefined);
    },

    setBounds(panes) {
      if (!window) return;
      visible = panes.filter(({ accountId }) => state.panes.includes(accountId));
      onScreen = visible.length > 0;
      for (const [accountId, view] of views) {
        if (visible.every((pane) => pane.accountId !== accountId)) view.setVisible(false);
      }
      const zoom = window.webContents.getZoomFactor();
      for (const { accountId, x, y, width, height } of visible) {
        const view = ensureView(accountId);
        if (!view) continue;
        view.setBounds({
          x: Math.round(x * zoom),
          y: Math.round(y * zoom),
          width: Math.round(width * zoom),
          height: Math.round(height * zoom),
        });
        view.setVisible(true);
      }
      showNote();
    },
    setNoteOpen: (open) => note.setOpen(open),
    noteContents: () => note.contents(),

    async flush() {
      await Promise.all(
        [...views.values()].map((view) => view.webContents.session.cookies.flushStore()),
      );
    },
  };
}
