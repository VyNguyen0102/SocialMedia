import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
} from 'electron';
import type { Account } from '../shared/accounts/types';
import { APP_SECRET_NAME } from '../shared/facebook/types';
import { checkVideos, violationMessage, type VideoViolation } from '../shared/media/video-rules';
import { APP_SECRET_OWNER_ID } from '../shared/secrets/types';
import { createAccountDeletion } from './accounts/deletion';
import { createAccountHandlers } from './accounts/handlers';
import { createHealthService } from './accounts/health';
import { partitionCleaner } from './accounts/partitions';
import { createPersonalLogin, findLoginCookie } from './accounts/personal-login';
import { createAccountsRepository } from './accounts/repository';
import { monitorSession } from './accounts/session-monitor';
import { createTagsRepository } from './accounts/tags-repository';
import {
  AVATAR_SCHEME,
  avatarUrl,
  registerAvatarProtocol,
  removeAvatar,
  saveAvatar,
} from './avatars';
import { createFallbackFolders } from './assisted/fallback';
import { createAssistedHandlers } from './assisted/handlers';
import { createPage } from './assisted/page';
import { loadSelectors } from './assisted/selectors';
import { createAssistedService } from './assisted/service';
import { createBrowserHandlers } from './browser/handlers';
import { createBrowserService } from './browser/service';
import { bundledMigrations } from './db/bundled-migrations';
import { openDatabase, type Db } from './db/database';
import { migrate } from './db/migrate';
import { createFacebookConnect, pageTokenName } from './facebook/connect';
import { createGraphClient } from './facebook/graph-client';
import { getFacebookEndpoints, getGraphConfig } from './facebook/graph-config';
import { createFacebookHandlers } from './facebook/handlers';
import { createFacebookPublisher } from './facebook/publisher';
import { createMainI18n } from './i18n';
import { runLoginWindow } from './facebook/login-window';
import { sendEvent } from './ipc/events';
import { createAppHandlers } from './ipc/handlers';
import { registerIpcHandlers } from './ipc/register';
import { getOsLocale } from './locale/os-locale';
import { createLogHandlers } from './logging/handlers';
import { createLogger, type AppLogger } from './logging/logger';
import { createMediaHandlers } from './media/handlers';
import { MEDIA_SCHEME, serveMedia } from './media/protocol';
import { loadVideoRules } from './media/video-rules';
import { createMediaService } from './media/service';
import { createPostsHandlers } from './posts/handlers';
import { resolveContent, type PostContent } from './posts/resolve-content';
import { createPostsService } from './posts/service';
import { createSchedulerHandlers } from './scheduler/handlers';
import { createNotifyHandlers } from './notify/handlers';
import { createProxyFetch } from './notify/proxy-fetch';
import { createTelegramNotifier } from './notify/telegram';
import { TELEGRAM_TOKEN_NAME } from '../shared/notify/types';
import { createReminder } from './scheduler/reminder';
import { createScheduler } from './scheduler/runtime';
import { createStatusView } from './scheduler/status-view';
import { createTargetsRepository } from './scheduler/targets';
import { createSecretHandlers } from './secrets/handlers';
import { createSecretStore, SecretUnreadableError } from './secrets/store';
import { createSettingsHandlers } from './settings/handlers';
import { createSettingsRepository } from './settings/repository';
import { createStartupErrorWindow } from './startup-error-window';
import { createTray } from './tray';
import { userDataOverride } from './user-data';
import { mainWindowOptions } from './window';

/** The main window, or the startup error window. Login windows are not kept here. */
let mainWindow: BrowserWindow | null = null;

function setMainWindow(win: BrowserWindow): void {
  mainWindow = win;
  win.on('closed', () => {
    mainWindow = null;
  });
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow(mainWindowOptions());
  setMainWindow(win);

  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => {
    sendEvent(win.webContents, 'app:ready', { version: app.getVersion() });
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

function openAppDatabase(path: string): Db {
  const db = openDatabase(path);
  try {
    migrate(db, bundledMigrations);
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

function focusExistingWindow(): void {
  const win = mainWindow;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  app.focus({ steal: true });
  win.focus();
}

/** Sends everything the app prints to the log file, without secrets. */
function startLogging(folder: string, getSecrets: () => string[]): AppLogger {
  const logger = createLogger({ folder, isPackaged: app.isPackaged, getSecrets });
  Object.assign(console, logger);
  process.on('uncaughtExceptionMonitor', (err) => logger.error('Uncaught exception:', err));
  process.on('unhandledRejection', (reason) => logger.error('Unhandled rejection:', reason));
  return logger;
}

async function start(): Promise<void> {
  let knownSecrets: string[] = [];
  const logFolder = join(app.getPath('userData'), 'logs');
  const logger = startLogging(logFolder, () => knownSecrets);
  logger.info(`Started version ${app.getVersion()} on ${process.platform}`);

  const dbPath = join(app.getPath('userData'), 'app.db');
  let db: Db;
  try {
    db = openAppDatabase(dbPath);
  } catch (err) {
    console.error('Startup failed:', err);
    setMainWindow(
      createStartupErrorWindow(err instanceof Error ? err.message : String(err), dbPath),
    );
    return;
  }
  app.on('will-quit', () => db.close());

  const getDb = (): Db => db;
  const notify = (
    event:
      | 'accounts:changed'
      | 'media:changed'
      | 'posts:changed'
      | 'browser:changed'
      | 'assisted:changed',
  ): void => {
    if (mainWindow) sendEvent(mainWindow.webContents, event, null);
  };
  const notifyAccountsChanged = (): void => notify('accounts:changed');

  const settings = createSettingsRepository(db, () => ({ osLocale: getOsLocale() }));
  const secrets = createSecretStore(getDb, safeStorage);
  const updateKnownSecrets = (): void => {
    knownSecrets = secrets.listPlaintextForRedaction();
  };
  secrets.onChange(updateKnownSecrets);
  updateKnownSecrets();
  const endpoints = getFacebookEndpoints(app.isPackaged);

  const accounts = createAccountsRepository(getDb);
  const graphConfig = () => getGraphConfig(settings, endpoints);
  const createClient = () => createGraphClient(graphConfig(), (url, init) => net.fetch(url, init));
  const getPageToken = ({ id, externalId }: Account): string | null => {
    try {
      return secrets.getSecret('account', id, pageTokenName(externalId ?? ''));
    } catch (err) {
      if (err instanceof SecretUnreadableError) return null;
      throw err;
    }
  };
  const health = createHealthService({
    accounts,
    getPageToken,
    checkPage: (pageId, token) => createClient().checkPage(pageId, token),
    getLoginUser: async (partition) =>
      (await findLoginCookie(session.fromPartition(partition), endpoints.cookieDomain))?.value ??
      null,
    onChanged: notifyAccountsChanged,
  });
  const personalLogin = createPersonalLogin(
    endpoints,
    accounts,
    notifyAccountsChanged,
    (accountId) => void health.checkAccount(accountId),
  );
  app.on('web-contents-created', (_event, contents) =>
    monitorSession(contents, endpoints.cookieDomain, health),
  );
  const browser = createBrowserService({
    accounts,
    settings,
    homeUrl: new URL('/', endpoints.loginUrl).href,
    onChanged: () => notify('browser:changed'),
    onClosed: (accountId) => {
      assisted.tabClosed(accountId);
      void health.checkAccount(accountId);
    },
  });
  app.on('before-quit', () => {
    void personalLogin.flush();
    void browser.flush();
  });
  const deletion = createAccountDeletion({
    getDb,
    accounts,
    secrets,
    partitions: partitionCleaner,
    removeAvatar,
  });
  deletion.addHook({ beforeDelete: (account) => personalLogin.close(account.id) });
  deletion.addHook({ beforeDelete: (account) => browser.close(account.id) });
  await deletion.retryPendingCleanup();

  const facebook = createFacebookConnect({
    accounts,
    secrets,
    getCredentials: () => ({
      appId: settings.get('facebook.appId') || null,
      appSecret: secrets.getSecret('app', APP_SECRET_OWNER_ID, APP_SECRET_NAME),
    }),
    createClient,
    login: (appId, differentAccount) => runLoginWindow(graphConfig(), appId, differentAccount),
    transaction: (run) => getDb().transaction(run)(),
    saveAvatar,
  });

  const mediaFolder = join(app.getPath('userData'), 'media');
  const media = createMediaService({ getDb, folder: mediaFolder });
  const posts = createPostsService({ getDb, accounts, media });
  media.setUsageProvider(posts.mediaUsage);
  deletion.addHook(posts.accountDeleteHook);

  const videoRules = loadVideoRules(
    app.isPackaged ? undefined : process.env['SMM_VIDEO_RULES_PATH'],
  );
  const contentOf = (postId: string, account: Account): PostContent =>
    resolveContent(posts.get(postId), account, media);
  const videoErrors = (account: Account, content: PostContent): VideoViolation[] =>
    checkVideos(content.media, account, videoRules).filter(({ severity }) => severity === 'error');
  const targets = createTargetsRepository({
    getDb,
    accounts,
    checkVideo: ({ accountId, postId }) => {
      const account = accounts.get(accountId ?? '');
      return videoErrors(account, contentOf(postId, account));
    },
  });
  const publishToPage = createFacebookPublisher({
    getConfig: graphConfig,
    fetch: (url, init) => net.fetch(url, init),
    getPageToken,
    onTokenExpired: (accountId) => {
      accounts.recordCheck(accountId, 'token_expired', 'TOKEN_EXPIRED');
      notifyAccountsChanged();
    },
    mediaFolder,
    checkContent: (account, content) =>
      videoErrors(account, content).map(violationMessage).join('; ') || null,
  });
  const folders = createFallbackFolders(join(app.getPath('temp'), 'smm-assisted'));
  const testTimeout = app.isPackaged ? undefined : process.env['SMM_ASSISTED_TIMEOUT_MS'];
  const assisted = createAssistedService({
    ...{ targets, accounts, folders, mediaFolder, getContent: contentOf },
    openPage: (accountId) => {
      const contents = browser.openHome(accountId);
      return { page: createPage(contents), getUrl: () => contents.getURL() };
    },
    showPage: (accountId) => {
      browser.open(accountId);
      if (mainWindow) {
        sendEvent(mainWindow.webContents, 'app:navigate', { path: '/accounts/browser' });
      }
    },
    loadSelectors: () => loadSelectors(join(app.getPath('userData'), 'assisted-selectors.json')),
    copyText: (text) => clipboard.writeText(text),
    openFolder: (path) => void shell.openPath(path),
    setAccountStatus: (accountId, status) => {
      accounts.setStatus(accountId, status);
      notifyAccountsChanged();
    },
    onChanged: () => {
      notify('assisted:changed');
      notify('posts:changed');
    },
    ...(testTimeout && { timeoutMs: Number(testTimeout) }),
  });
  const mainI18n = createMainI18n(settings);
  const openWindow = (): void => {
    if (mainWindow) focusExistingWindow();
    else openMainWindow();
  };
  const remind = createReminder(mainI18n, (targetId) => {
    openWindow();
    try {
      assisted.start(targetId);
    } catch (err) {
      logger.warn(`Could not open a due post: ${String(err)}`);
      if (mainWindow) sendEvent(mainWindow.webContents, 'app:navigate', { path: '/posts/waiting' });
    }
  });
  const testTelegram = app.isPackaged ? undefined : process.env['SMM_TEST_TELEGRAM'];
  const telegram = createTelegramNotifier({
    settings,
    getToken: () => secrets.getSecret('app', APP_SECRET_OWNER_ID, TELEGRAM_TOKEN_NAME),
    i18n: mainI18n,
    fetch: createProxyFetch(() => settings.get('telegram.proxyUrl')),
    ...(testTelegram && { baseUrl: testTelegram }),
  });
  const isPaused = (): boolean => settings.get('scheduler.paused');
  const scheduler = createScheduler({
    targets,
    accounts,
    publish: ({ postId }, account) => publishToPage(account, contentOf(postId, account)),
    onDue: (target) => {
      remind(target);
      telegram.postDue(target, posts.get(target.postId).text);
    },
    onFailed: (target, message) => {
      logger.error(`Post for ${target.accountName} failed: ${message}`);
      telegram.postFailed(target, message);
    },
    onChanged: () => notify('posts:changed'),
    isPaused,
  });
  settings.onChange((key) => {
    if (key !== 'scheduler.paused') return;
    notify('posts:changed');
    scheduler.tick();
  });

  registerAvatarProtocol();
  protocol.handle('media', (request) =>
    serveMedia(mediaFolder, request.url, request.headers.get('range')),
  );
  registerIpcHandlers(ipcMain, {
    ...createAppHandlers(app),
    ...createSettingsHandlers(settings),
    ...createSecretHandlers(secrets),
    ...createLogHandlers(logFolder, logger, (path) => shell.openPath(path)),
    ...createAccountHandlers({
      accounts,
      tags: createTagsRepository(getDb),
      deletion,
      personalLogin,
      health,
      avatarUrl,
      onChanged: notifyAccountsChanged,
    }),
    ...createBrowserHandlers(browser),
    ...createFacebookHandlers(facebook, (url) => shell.openExternal(url), notifyAccountsChanged),
    ...createMediaHandlers(media, videoRules, () => notify('media:changed')),
    ...createPostsHandlers(posts, (savedId) => {
      if (savedId !== undefined) targets.recheck(savedId);
      notify('posts:changed');
    }),
    ...createNotifyHandlers(telegram),
    ...createAssistedHandlers(assisted, () => shell.openPath(app.getPath('userData'))),
    ...createSchedulerHandlers({
      ...{ targets, accounts, posts, scheduler, settings },
      view: createStatusView({ getDb, targets, accounts, isPaused }),
      openExternal: (url) => shell.openExternal(url),
      onChanged: () => notify('posts:changed'),
    }),
  });
  const tray = createTray(settings, mainI18n, openWindow);
  const openMainWindow = (): void => {
    const win = createMainWindow();
    browser.attach(win);
    tray.keepRunning(win);
  };
  openMainWindow();
  scheduler.start();
  void folders.cleanUp((name) => {
    try {
      return targets.get(name).status !== 'publishing';
    } catch {
      return false; // From another copy of the app.
    }
  });
  powerMonitor.on('resume', () => scheduler.tick());
  app.on('will-quit', () => scheduler.stop());
  // Tests with prepared statuses turn the first check off.
  if (app.isPackaged || !process.env['SMM_TEST_NO_AUTO_CHECK']) health.start();
  app.on('will-quit', () => health.stop());

  app.on('activate', openWindow);
}

// The single-instance lock is keyed to userData, so the override comes first.
const userData = userDataOverride();
if (userData) app.setPath('userData', userData);

if (app.requestSingleInstanceLock()) {
  protocol.registerSchemesAsPrivileged([AVATAR_SCHEME, MEDIA_SCHEME]);
  app.on('second-instance', focusExistingWindow);
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  void app.whenReady().then(start);
} else {
  app.exit(0);
}
