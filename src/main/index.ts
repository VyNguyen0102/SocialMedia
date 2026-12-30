import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, net, protocol, safeStorage, session, shell } from 'electron';
import { APP_SECRET_NAME } from '../shared/facebook/types';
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
import { createBrowserHandlers } from './browser/handlers';
import { createBrowserService } from './browser/service';
import { bundledMigrations } from './db/bundled-migrations';
import { openDatabase, type Db } from './db/database';
import { migrate } from './db/migrate';
import { createFacebookConnect, pageTokenName } from './facebook/connect';
import { createGraphClient } from './facebook/graph-client';
import { getFacebookEndpoints, getGraphConfig } from './facebook/graph-config';
import { createFacebookHandlers } from './facebook/handlers';
import { runLoginWindow } from './facebook/login-window';
import { sendEvent } from './ipc/events';
import { createAppHandlers } from './ipc/handlers';
import { registerIpcHandlers } from './ipc/register';
import { getOsLocale } from './locale/os-locale';
import { createLogHandlers } from './logging/handlers';
import { createLogger, type AppLogger } from './logging/logger';
import { createMediaHandlers } from './media/handlers';
import { MEDIA_SCHEME, serveMedia } from './media/protocol';
import { createMediaService } from './media/service';
import { createPostsHandlers } from './posts/handlers';
import { createPostsService } from './posts/service';
import { createSecretHandlers } from './secrets/handlers';
import { createSecretStore, SecretUnreadableError } from './secrets/store';
import { createSettingsHandlers } from './settings/handlers';
import { createSettingsRepository } from './settings/repository';
import { createStartupErrorWindow } from './startup-error-window';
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
    event: 'accounts:changed' | 'media:changed' | 'posts:changed' | 'browser:changed',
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
  const health = createHealthService({
    accounts,
    getPageToken: ({ id, externalId }) => {
      try {
        return secrets.getSecret('account', id, pageTokenName(externalId ?? ''));
      } catch (err) {
        if (err instanceof SecretUnreadableError) return null;
        throw err;
      }
    },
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
    onClosed: (accountId) => void health.checkAccount(accountId),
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

  registerAvatarProtocol();
  protocol.handle('media', (request) => serveMedia(mediaFolder, request.url));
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
    ...createMediaHandlers(media, () => notify('media:changed')),
    ...createPostsHandlers(posts, () => notify('posts:changed')),
  });
  browser.attach(createMainWindow());
  // Tests with prepared statuses turn the first check off.
  if (app.isPackaged || !process.env['SMM_TEST_NO_AUTO_CHECK']) health.start();
  app.on('will-quit', () => health.stop());

  app.on('activate', () => {
    if (!mainWindow) browser.attach(createMainWindow());
  });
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
