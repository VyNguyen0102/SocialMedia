import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  net,
  Notification,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
  webContents,
  type OpenDialogOptions,
  type WebContents,
} from 'electron';
import type { Account, Platform } from '../shared/accounts/types';
import { APP_SECRET_NAME } from '../shared/facebook/types';
import { THREADS_SECRET_NAME } from '../shared/threads/types';
import { checkVideos, violationMessage, type VideoViolation } from '../shared/media/video-rules';
import { APP_SECRET_OWNER_ID } from '../shared/secrets/types';
import { createAccountDeletion } from './accounts/deletion';
import { createAccountHandlers } from './accounts/handlers';
import { createHealthService } from './accounts/health';
import { createAccountNetwork } from './accounts/network';
import { partitionCleaner } from './accounts/partitions';
import { createPersonalLogin, findLoginUser } from './accounts/personal-login';
import { createProxyTester } from './accounts/proxy-tester';
import { createAccountsRepository } from './accounts/repository';
import { accountIdOfSession, monitorSession } from './accounts/session-monitor';
import { createTagsRepository } from './accounts/tags-repository';
import {
  AVATAR_SCHEME,
  avatarUrl,
  registerAvatarProtocol,
  removeAvatar,
  saveAvatar,
} from './avatars';
import { createFallbackFolders } from './assisted/fallback';
import { createAiHandlers } from './ai/handlers';
import type { AiFetch } from './ai/http';
import { generateText, testText, type GenerateRequest, type GenerateResult } from './ai/llm';
import { createImageHandlers, createImageStudio } from './ai/image-studio';
import { testRemote } from './ai/images';
import { createPostWriter } from './ai/post-writer';
import { createPromptHandlers, createPromptsRepository } from './ai/prompts';
import { createAiRegistry } from './ai/registry';
import { createVideoJobHandlers, createVideoJobs } from './ai/video-jobs';
import { createAssistedHandlers } from './assisted/handlers';
import { createPage } from './assisted/page';
import { createSites, isLoginUrl, isSiteUrl, isUnfinishedLoginUrl } from './accounts/sites';
import { pageName } from '../shared/browser/bookmarks';
import { loadSelectors } from './assisted/selectors';
import { createAssistedService } from './assisted/service';
import { autoUpdater } from 'electron-updater';
import { createUpdateHandlers } from './update/handlers';
import { createUpdateService, type Updater } from './update/service';
import { createBackupHandlers } from './backup/handlers';
import { createBackupService } from './backup/service';
import { openWithRestore, type StartResult } from './backup/swap';
import { createBookmarksRepository } from './browser/bookmarks';
import { createFetcher } from './collect/fetcher';
import { createMcpServer } from './mcp/server';
import { createMcpTools } from './mcp/tools';
import { createCollectHandlers } from './collect/handlers';
import type { ScanPage } from './collect/reader';
import { createCollectRepository } from './collect/repository';
import { createScanner } from './collect/scanner';
import { readPagePosts, showWholePost } from './browser/page-posts';
import { createBrowserHandlers } from './browser/handlers';
import { createBrowserService } from './browser/service';
import { bundledMigrations } from './db/bundled-migrations';
import { openDatabase, type Db } from './db/database';
import { migrate } from './db/migrate';
import { tokenName } from './accounts/token-name';
import { createFacebookConnect } from './facebook/connect';
import { createGraphClient, scopesFor, type Fetch } from './facebook/graph-client';
import { createMediaHosts } from './facebook/media-host';
import { getFacebookEndpoints, getGraphConfig } from './facebook/graph-config';
import { createFacebookHandlers } from './facebook/handlers';
import { createFacebookPublisher } from './facebook/publisher';
import { createMainI18n } from './i18n';
import {
  dialogUrl,
  OAUTH_PARTITION,
  runLoginWindow,
  THREADS_OAUTH_PARTITION,
} from './facebook/login-window';
import { createContainerPublish } from './platforms/container-publisher';
import { createPublisher, type Publisher, type PublisherDeps } from './platforms/publisher';
import { PublishError } from './platforms/requests';
import { createThreadsClient, getThreadsEndpoints, THREADS_VERSION } from './threads/client';
import { createThreadsConnect } from './threads/connect';
import { createThreadsHandlers } from './threads/handlers';
import { createImportHandlers } from './import/handlers';
import { createImportService } from './import/service';
import { sendEvent } from './ipc/events';
import { CodedError, toIpcResult } from './ipc/result';
import { createAppHandlers } from './ipc/handlers';
import { registerIpcHandlers } from './ipc/register';
import { getOsLocale } from './locale/os-locale';
import { createLogHandlers } from './logging/handlers';
import { createLogger, type AppLogger } from './logging/logger';
import { createImageCropper } from './media/crop';
import { createMediaHandlers } from './media/handlers';
import { MEDIA_SCHEME, serveMedia } from './media/protocol';
import { loadVideoRules } from './media/video-rules';
import { createMediaService } from './media/service';
import { createPostsHandlers } from './posts/handlers';
import { resolveContent, type PostContent } from './posts/resolve-content';
import { createPostsService } from './posts/service';
import { describeLabel } from '../shared/samples/label-text';
import { createMakerHandlers } from './maker/handlers';
import { createProductsRepository } from './maker/products';
import { createPublishedPostReader } from './samples/from-post';
import { createDraftReviewer, createSampleWriter } from './maker/writer';
import { createSampleAnalyzer } from './samples/analyzer';
import { createSampleImport } from './samples/import';
import { createSamplesHandlers } from './samples/handlers';
import { createSamplesService } from './samples/service';
import { createSchedulerHandlers } from './scheduler/handlers';
import { createNotifyHandlers } from './notify/handlers';
import { netFetch } from './ai/net-fetch';
import { createProxyFetch } from './notify/proxy-fetch';
import { createTelegramNotifier } from './notify/telegram';
import { TELEGRAM_TOKEN_NAME } from '../shared/notify/types';
import { createReminder } from './scheduler/reminder';
import { createScheduler } from './scheduler/runtime';
import { createStatsHandlers } from './stats/handlers';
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

/** Loads the app's page, at a route if there is a hash, and keeps it from going elsewhere. */
function loadApp(contents: WebContents, hash = ''): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  const devOrigin =
    !app.isPackaged && devUrl && URL.canParse(devUrl) ? new URL(devUrl).origin : null;
  const prodIndex = pathToFileURL(join(__dirname, '../renderer/index.html')).href;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    const allowed =
      devOrigin !== null
        ? URL.canParse(url) && new URL(url).origin === devOrigin
        : url === prodIndex || url.startsWith(`${prodIndex}#`);
    if (!allowed) event.preventDefault();
  });
  if (!app.isPackaged && devUrl) {
    void contents.loadURL(hash ? `${devUrl}#${hash}` : devUrl);
  } else {
    void contents.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : {});
  }
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow(mainWindowOptions());
  setMainWindow(win);

  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => {
    sendEvent(win.webContents, 'app:ready', { version: app.getVersion() });
  });

  loadApp(win.webContents);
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
  let restore: StartResult['restore'];
  try {
    ({ db, restore } = openWithRestore(app.getPath('userData'), () => openAppDatabase(dbPath)));
  } catch (err) {
    console.error('Startup failed:', err);
    setMainWindow(
      createStartupErrorWindow(err instanceof Error ? err.message : String(err), dbPath),
    );
    return;
  }
  app.on('will-quit', () => db.close());
  if (restore?.ok) logger.info('Restored a backup');

  const getDb = (): Db => db;
  /** Set once the browser exists. */
  let noteContents = (): WebContents | null => null;
  const notify = (
    event:
      | 'accounts:changed'
      | 'media:changed'
      | 'posts:changed'
      | 'samples:changed'
      | 'collect:changed'
      | 'mcp:changed'
      | 'products:changed'
      | 'browser:changed'
      | 'update:changed'
      | 'assisted:changed'
      | 'ai:changed'
      | 'jobs:changed'
      | 'prompts:changed',
  ): void => {
    if (mainWindow) sendEvent(mainWindow.webContents, event, null);
    if (event === 'accounts:changed' || event === 'browser:changed') {
      const note = noteContents();
      if (note) sendEvent(note, event, null);
    }
  };
  const notifyAccountsChanged = (): void => notify('accounts:changed');

  const settings = createSettingsRepository(db, () => ({ osLocale: getOsLocale() }));
  const secrets = createSecretStore(getDb, safeStorage);
  const updateKnownSecrets = (): void => {
    knownSecrets = secrets.listPlaintextForRedaction();
  };
  secrets.onChange(updateKnownSecrets);
  updateKnownSecrets();
  const ai = createAiRegistry(getDb, secrets);
  const aiFetch: AiFetch = netFetch;
  const endpoints = getFacebookEndpoints(app.isPackaged);

  const accounts = createAccountsRepository(getDb);
  const graphConfig = () => getGraphConfig(settings, endpoints);
  const apiFetch: Fetch = (url, init) => net.fetch(url, init);
  const createClient = () => createGraphClient(graphConfig(), apiFetch);
  const getPageToken = (account: Account): string | null => {
    try {
      return secrets.getSecret('account', account.id, tokenName(account));
    } catch (err) {
      if (err instanceof SecretUnreadableError) return null;
      throw err;
    }
  };
  const testEnv = (name: string): string | undefined =>
    app.isPackaged ? undefined : process.env[name];
  const sites = createSites(endpoints, testEnv('SMM_TEST_SITES'));
  const siteOf = (accountId: string) => {
    const account = accounts.list().find(({ id }) => id === accountId);
    return account && sites[account.platform];
  };
  const threadsEndpoints = getThreadsEndpoints(testEnv('SMM_TEST_THREADS'));
  const threadsClient = createThreadsClient(threadsEndpoints, apiFetch);
  const threads = createThreadsConnect({
    ...{ accounts, secrets, saveAvatar, client: threadsClient, getToken: getPageToken },
    getApp: () => {
      const appId = settings.get('threads.appId');
      const redirectUri = settings.get('threads.redirectUri');
      const appSecret = secrets.getSecret('app', APP_SECRET_OWNER_ID, THREADS_SECRET_NAME);
      return appId && redirectUri && appSecret ? { appId, redirectUri, appSecret } : null;
    },
    login: (threadsApp, differentAccount) =>
      runLoginWindow({
        ...{ title: 'Threads', partition: THREADS_OAUTH_PARTITION, differentAccount },
        getUrl: (state) => threadsClient.loginUrl(threadsApp, state),
        redirectUrl: threadsApp.redirectUri,
      }),
    transaction: (run) => getDb().transaction(run)(),
  });
  const health = createHealthService({
    accounts,
    getPageToken,
    renewToken: (account, token) =>
      account.platform === 'threads' ? threads.renewToken(account, token) : Promise.resolve(token),
    checkPage: async (pageId, token, { platform }) => {
      if (platform === 'threads') await threadsClient.getProfile(token);
      else await createClient().checkPage(pageId, token);
    },
    getLoginUser: (partition, { platform }) =>
      findLoginUser(session.fromPartition(partition), sites[platform]),
    onChanged: notifyAccountsChanged,
  });
  const personalLogin = createPersonalLogin(
    sites,
    accounts,
    notifyAccountsChanged,
    (accountId) => void health.checkAccount(accountId),
  );
  const network = createAccountNetwork({
    ...{ accounts, secrets, log: logger },
    transaction: (run) => getDb().transaction(run)(),
    getSession: (partition) => session.fromPartition(partition),
    getContents: (accountId) =>
      webContents
        .getAllWebContents()
        .filter((contents) => accountIdOfSession(contents.session) === accountId),
    reloadTabs: (accountId) => browser.run(accountId, 'reload'),
    testProxy: createProxyTester({
      echoUrl: testEnv('SMM_PROXY_TEST_ECHO_URL') ?? 'https://api.ipify.org?format=json',
      timeoutMs: Number(testEnv('SMM_PROXY_TEST_TIMEOUT_MS') ?? 15_000),
    }),
    onProblemsChanged: () => notify('browser:changed'),
  });
  app.on('web-contents-created', (_event, contents) => {
    monitorSession(contents, siteOf, health);
    const accountId = accountIdOfSession(contents.session);
    if (accountId !== null) network.watch(accountId, contents);
  });
  app.on('login', (event, contents, _details, challenge, callback) => {
    const accountId = contents && accountIdOfSession(contents.session);
    if (!accountId) return;
    if (network.answer(accountId, contents, challenge, callback)) event.preventDefault();
  });
  const browser = createBrowserService({
    accounts,
    settings,
    homeUrl: (platform) => sites[platform].homeUrl,
    hasProxyProblem: (accountId) => network.hasProblem(accountId),
    loadApp,
    onChanged: () => notify('browser:changed'),
    onClosed: (accountId) => {
      assisted.tabClosed(accountId);
      void health.checkAccount(accountId);
    },
  });
  noteContents = () => browser.noteContents();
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
  // Before anything opens a page of an account.
  await network.applyAll();

  const facebook = createFacebookConnect({
    accounts,
    secrets,
    getCredentials: () => ({
      appId: settings.get('facebook.appId') || null,
      appSecret: secrets.getSecret('app', APP_SECRET_OWNER_ID, APP_SECRET_NAME),
    }),
    createClient,
    login: (appId, differentAccount, platform) => {
      const config = graphConfig();
      return runLoginWindow({
        ...{ title: 'Facebook', partition: OAUTH_PARTITION, differentAccount },
        getUrl: (state) => dialogUrl(config, appId, state, scopesFor(platform)),
        redirectUrl: config.redirectUrl,
      });
    },
    transaction: (run) => getDb().transaction(run)(),
    saveAvatar,
  });

  const mediaFolder = join(app.getPath('userData'), 'media');
  const media = createMediaService({ getDb, folder: mediaFolder });
  const posts = createPostsService({
    ...{ getDb, accounts, media },
    cancelAssisted: (targetId) => assisted.finish(targetId, 'cancelled'),
  });
  const samples = createSamplesService(getDb);
  /** The account's open page, if posts can be read from it. */
  const postsPageOf = (accountId: string) => {
    const contents = browser.contentsOf(accountId);
    const { platform } = accounts.get(accountId);
    const site = sites[platform];
    if (!contents || platform === 'instagram' || !isSiteUrl(site, contents.getURL())) return null;
    return { platform, site, page: createPage(contents) };
  };
  const testPause = testEnv('SMM_TEST_SCAN_PAUSE_MS');
  const bookmarks = createBookmarksRepository(getDb);
  const isLoggedIn = async ({ partition, platform }: Pick<Account, 'partition' | 'platform'>) =>
    partition !== null &&
    (await findLoginUser(session.fromPartition(partition), sites[platform])) !== null;
  const collectDeps = {
    ...{ repository: createCollectRepository(getDb), samples },
    pageOf: (accountId: string): ScanPage | null => {
      const contents = browser.contentsOf(accountId);
      const opened = accounts.list().some(({ id }) => id === accountId) && postsPageOf(accountId);
      if (!contents || !opened) return null;
      const { platform, page, site } = opened;
      const url = contents.getURL();
      return {
        ...{ platform, page, url, title: pageName(contents.getTitle()) },
        isOwnLink: (link: string) => isSiteUrl(site, link),
        blocked: isLoginUrl(site, url) || isUnfinishedLoginUrl(site, url),
        shown: browser.isShown(accountId),
      };
    },
    open: (accountId: string, url: string) => browser.openPage(accountId, url),
    onChanged: () => notify('collect:changed'),
    onSaved: () => notify('samples:changed'),
    logError: (message: string) => logger.warn(message),
    ...(testPause && { pauseMs: Number(testPause) }),
  };
  const scanner = createScanner({ ...collectDeps, isBusy: () => fetcher.isRunning() });
  const fetcher = createFetcher({
    ...collectDeps,
    accounts: () => accounts.list(),
    bookmarks: () => bookmarks.list(),
    excluded: () => settings.get('collect.excluded'),
    hasTab: (accountId) => browser.getInfo().tabs.some((tab) => tab.accountId === accountId),
    closeTab: (accountId) => browser.close(accountId),
    isLoggedIn: async (accountId) => {
      const account = accounts.list().find(({ id }) => id === accountId);
      return account !== undefined && (await isLoggedIn(account));
    },
    isInUse: (accountId) => assisted.list().some((flow) => flow.accountId === accountId),
    isScanOpen: () => scanner.isOpen(),
  });
  media.setUsageProvider({
    getUsage: (id) => ({
      ...posts.mediaUsage.getUsage(id),
      samples: samples.textsWithMedia(id),
    }),
    release: (item) => posts.mediaUsage.release(item),
  });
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
  const publisherDeps: PublisherDeps = {
    getPageToken,
    onTokenExpired: (accountId) => {
      accounts.recordCheck(accountId, 'token_expired', 'TOKEN_EXPIRED');
      notifyAccountsChanged();
    },
    mediaFolder,
    checkContent: (account, content) =>
      videoErrors(account, content).map(violationMessage).join('; ') || null,
  };
  const graphBase = (): string => `${graphConfig().graphBase}/${graphConfig().version}`;
  const openPageHost = createMediaHosts({ getBase: graphBase, fetch: apiFetch, mediaFolder });
  const publishers: Record<Platform, Publisher> = {
    facebook: createFacebookPublisher({
      ...publisherDeps,
      ...{ getConfig: graphConfig, fetch: apiFetch },
    }),
    instagram: createPublisher(
      publisherDeps,
      createContainerPublish({
        ...{ platform: 'instagram', getBase: graphBase, fetch: apiFetch, mediaFolder },
        openHost: openPageHost,
      }),
    ),
    threads: createPublisher(
      publisherDeps,
      createContainerPublish({
        ...{ platform: 'threads', fetch: apiFetch, mediaFolder },
        getBase: () => `${threadsEndpoints.apiBase}/${THREADS_VERSION}`,
        // A Threads token cannot keep files, so any connected page has to.
        openHost: () => {
          for (const account of accounts.list()) {
            if (account.type !== 'fanpage' || account.status === 'token_expired') continue;
            const token = getPageToken(account);
            if (token !== null) return openPageHost(token);
          }
          throw new PublishError(
            'Connect a Facebook page first: Threads loads images and videos from it',
            'NO_MEDIA_HOST',
          );
        },
      }),
    ),
  };
  const folders = createFallbackFolders(join(app.getPath('temp'), 'smm-assisted'));
  const testTimeout = app.isPackaged ? undefined : process.env['SMM_ASSISTED_TIMEOUT_MS'];
  const assisted = createAssistedService({
    ...{ targets, accounts, folders, mediaFolder, getContent: contentOf },
    openPage: async (accountId) => {
      const contents = await browser.openHome(accountId);
      return { page: createPage(contents), getUrl: () => contents.getURL() };
    },
    showPage: (accountId) => {
      browser.open(accountId);
      if (mainWindow) {
        sendEvent(mainWindow.webContents, 'app:navigate', { path: '/accounts/browser' });
      }
    },
    sites,
    isLoggedIn,
    loadSelectors: (platform) => {
      const suffix = platform === 'facebook' ? '' : `-${platform}`;
      return loadSelectors(
        platform,
        join(app.getPath('userData'), `assisted-selectors${suffix}.json`),
      );
    },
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
  const textOf = ({ postId, accountId }: { postId: string; accountId: string | null }): string => {
    const post = posts.get(postId);
    return accountId === null ? post.text : contentOf(postId, accounts.get(accountId)).text;
  };
  const prompts = createPromptsRepository(getDb);
  const generate = async (request: GenerateRequest): Promise<GenerateResult> => {
    const provider = ai.getDefault('llm');
    if (!provider) throw new CodedError('NO_AI_PROVIDER', 'No default text provider');
    return generateText(aiFetch, provider, request);
  };
  const writer = createPostWriter({
    ...{ prompts, posts, accounts, generate, getLanguage: () => settings.get('ui.language') },
  });
  const isPaused = (): boolean => settings.get('scheduler.paused');
  let restarting = false;
  const scheduler = createScheduler({
    targets,
    accounts,
    publish: ({ postId }, account) =>
      publishers[account.platform](account, contentOf(postId, account)),
    onDue: (target) => {
      remind(target);
      telegram.postDue(target, textOf(target));
    },
    onFailed: (target, message) => {
      logger.error(`Post for ${target.accountName} failed: ${message}`);
      telegram.postFailed(target, message);
    },
    onChanged: () => notify('posts:changed'),
    isPaused: () => restarting || isPaused(),
  });
  settings.onChange((key) => {
    if (key !== 'scheduler.paused') return;
    notify('posts:changed');
    scheduler.tick();
  });

  const mcp = createMcpServer({
    userData: app.getPath('userData'),
    callTool: createMcpTools({
      ...{ accounts, samples, posts, fetcher },
      targets: {
        schedule: (...args) => {
          const result = targets.schedule(...args);
          scheduler.tick();
          return result;
        },
        unschedule: (ids) => targets.unschedule(ids),
      },
      resultRules: () => settings.get('samples.resultRules'),
      canSchedule: () => settings.get('mcp.canSchedule'),
      riskAccepted: () => settings.get('collect.riskAccepted'),
      showBrowser: () => {
        openWindow();
        if (mainWindow) {
          sendEvent(mainWindow.webContents, 'app:navigate', { path: '/accounts/browser' });
        }
      },
      onSamplesChanged: () => notify('samples:changed'),
      onPostsChanged: () => notify('posts:changed'),
    }),
    onChanged: () => notify('mcp:changed'),
    logError: (message) => logger.warn(message),
  });
  settings.onChange((key) => {
    if (key === 'mcp.enabled') void mcp.setEnabled(settings.get('mcp.enabled'));
  });

  const studio = createImageStudio({
    ...{ registry: ai, media, fetch: aiFetch },
    onProgress: (id, done) => {
      if (mainWindow) sendEvent(mainWindow.webContents, 'images:progress', { session: id, done });
    },
  });
  // Without a reference, a notification can disappear with its click handler.
  const jobNotices = new Set<Notification>();
  const testTick = app.isPackaged ? undefined : process.env['SMM_JOBS_TICK_MS'];
  const videoJobs = createVideoJobs({
    ...{ getDb, registry: ai, media, fetch: aiFetch },
    onChanged: () => notify('jobs:changed'),
    onVideo: (item, target) => {
      notify('media:changed');
      if (!target) return;
      const { postId, accountId } = target;
      try {
        posts.attachMedia(postId, accountId, item.id);
      } catch (err) {
        logger.warn(`Could not add a video to its post: ${String(err)}`);
        return;
      }
      targets.recheck(postId);
      notify('posts:changed');
      if (!mainWindow) return;
      const added = { id: item.id, name: item.originalName, sha256: item.sha256 };
      sendEvent(mainWindow.webContents, 'jobs:attached', { postId, accountId, media: added });
    },
    onFinished: ({ status, prompt }) => {
      if (!Notification.isSupported()) return;
      const done = status === 'succeeded';
      const notice = new Notification({
        title: mainI18n.t(done ? 'jobs.doneTitle' : 'jobs.failedTitle'),
        body: prompt.slice(0, 100),
      });
      jobNotices.add(notice);
      notice.on('close', () => jobNotices.delete(notice));
      notice.on('click', () => {
        openWindow();
        if (mainWindow) sendEvent(mainWindow.webContents, 'app:navigate', { path: '/jobs' });
      });
      notice.show();
    },
    ...(testTick && { tickMs: Number(testTick) }),
  });

  const tags = createTagsRepository(getDb);
  const importer = createImportService({
    ...{ accounts, tags, media, posts, targets, i18n: mainI18n, fetch: aiFetch },
  });
  const backup = createBackupService({
    ...{ getDb, secrets, cipher: safeStorage, migrations: bundledMigrations },
    userData: app.getPath('userData'),
    appVersion: app.getVersion(),
    isPosting: () => targets.listByStatus('publishing').length > 0,
  });
  const updateUrl = testEnv('SMM_TEST_UPDATE_URL');
  if (updateUrl !== undefined) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.setFeedURL({ provider: 'generic', url: updateUrl });
  }
  if (app.isPackaged || updateUrl !== undefined) autoUpdater.logger = null;
  const updates = createUpdateService({
    updater: app.isPackaged || updateUrl !== undefined ? (autoUpdater as Updater) : null,
    canInstall: process.platform === 'win32',
    holdPosts: (hold) => {
      restarting = hold;
      if (!hold) scheduler.tick();
    },
    postsDone: () => scheduler.idle(),
    isBusy: () => backup.isBusy(),
    openExternal: (url) => shell.openExternal(url),
    onChanged: () => notify('update:changed'),
  });
  const backupFilter = [{ name: 'Social Media Manager', extensions: ['smmbackup'] }];
  const xlsxFilter = [{ name: 'Excel', extensions: ['xlsx'] }];
  const xlsxDialogs = {
    chooseFile: async () => {
      const options: OpenDialogOptions = { properties: ['openFile'], filters: xlsxFilter };
      return (await dialog.showOpenDialog(options)).filePaths[0] ?? null;
    },
    chooseTarget: async (name: string) => {
      const defaultPath = join(app.getPath('downloads'), name);
      const result = await dialog.showSaveDialog({ defaultPath, filters: xlsxFilter });
      return result.filePath || null;
    },
  };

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
      tags,
      deletion,
      personalLogin,
      health,
      network,
      avatarUrl,
      onChanged: notifyAccountsChanged,
    }),
    ...createBrowserHandlers({
      ...{ browser, bookmarks },
      readPosts: async (accountId) => {
        const open = postsPageOf(accountId);
        if (!open) return { supported: false, posts: [] };
        const { platform, page, site } = open;
        const posts = await readPagePosts(page, platform, (url) => isSiteUrl(site, url));
        return {
          supported: true,
          posts: posts.map((post) => ({
            ...post,
            sampleId: post.truncated ? null : samples.findSame(platform, post.text),
          })),
        };
      },
      showWholePost: async (accountId, element, start) => {
        const open = postsPageOf(accountId);
        return open !== null && showWholePost(open.page, open.platform, element, start);
      },
      onChanged: () => notify('browser:changed'),
    }),
    ...createCollectHandlers(scanner, fetcher),
    'mcp:get': () =>
      toIpcResult(() => ({
        ...{ enabled: settings.get('mcp.enabled'), ...mcp.state() },
        command: process.execPath,
        args: [join(__dirname, 'mcp-bridge.js'), app.getPath('userData')],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      })),
    ...createFacebookHandlers(facebook, (url) => shell.openExternal(url), notifyAccountsChanged),
    ...createThreadsHandlers(threads, notifyAccountsChanged),
    ...createMediaHandlers(media, videoRules, createImageCropper(media, mediaFolder), () => {
      notify('media:changed');
      notify('samples:changed');
    }),
    ...createSamplesHandlers({
      ...{ samples, ...xlsxDialogs, getLanguage: mainI18n.getLanguage },
      readPost: createPublishedPostReader({ getDb, posts, media }),
      importer: createSampleImport({ samples, i18n: mainI18n }),
      analyzer: createSampleAnalyzer({
        ...{ generate, getLanguage: mainI18n.getLanguage },
        describe: describeLabel(mainI18n.t),
      }),
      openExternal: (url) => shell.openExternal(url),
      onChanged: () => notify('samples:changed'),
    }),
    ...createPostsHandlers(posts, (savedId) => {
      if (savedId !== undefined) targets.recheck(savedId);
      // A deleted post no longer counts for its samples.
      else notify('samples:changed');
      notify('posts:changed');
    }),
    ...createMakerHandlers({
      ...{ posts, products: createProductsRepository(getDb) },
      write: createSampleWriter({ generate, getLanguage: mainI18n.getLanguage }),
      review: createDraftReviewer({ generate, getLanguage: mainI18n.getLanguage }),
      onProductsChanged: () => notify('products:changed'),
      onPostsCreated: () => {
        notify('posts:changed');
        notify('samples:changed');
      },
    }),
    ...createAiHandlers(
      ai,
      (config) => (config.kind === 'llm' ? testText(aiFetch, config) : testRemote(aiFetch, config)),
      writer,
      () => notify('ai:changed'),
      () => notify('posts:changed'),
    ),
    ...createImageHandlers(studio, () => notify('media:changed')),
    ...createVideoJobHandlers(videoJobs),
    ...createPromptHandlers(prompts, () => notify('prompts:changed')),
    ...createImportHandlers({
      service: importer,
      ...xlsxDialogs,
      getLanguage: mainI18n.getLanguage,
      onImported: () => {
        notify('media:changed');
        notify('posts:changed');
        scheduler.tick();
      },
    }),
    ...createBackupHandlers({
      service: backup,
      chooseTarget: async (name) => {
        const defaultPath = join(app.getPath('documents'), name);
        const result = await dialog.showSaveDialog({ defaultPath, filters: backupFilter });
        return result.filePath || null;
      },
      chooseFile: async () => {
        const options: OpenDialogOptions = { properties: ['openFile'], filters: backupFilter };
        return (await dialog.showOpenDialog(options)).filePaths[0] ?? null;
      },
      restart: () => {
        scheduler.stop();
        videoJobs.stop();
        // Tests start the app again themselves.
        if (testEnv('SMM_TEST_NO_RELAUNCH') === undefined) app.relaunch();
        app.quit();
      },
    }),
    ...createUpdateHandlers(updates),
    ...createStatsHandlers(getDb, async (name) => {
      const defaultPath = join(app.getPath('downloads'), name);
      const filters = [{ name: 'CSV', extensions: ['csv'] }];
      return (await dialog.showSaveDialog({ defaultPath, filters })).filePath || null;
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
  void mcp.setEnabled(settings.get('mcp.enabled'));
  app.on('will-quit', () => mcp.stop());
  const tray = createTray(settings, mainI18n, openWindow);
  const openMainWindow = (): void => {
    const win = createMainWindow();
    browser.attach(win);
    tray.keepRunning(win);
  };
  openMainWindow();
  if (restore?.ok === false) {
    logger.error(`Restore failed: ${restore.reason}`);
    void dialog.showMessageBox({
      type: 'error',
      message: mainI18n.t('backup.failed'),
      detail: restore.reason,
    });
  }
  scheduler.start();
  videoJobs.start();
  updates.start();
  app.on('will-quit', () => updates.stop());
  app.on('will-quit', () => videoJobs.stop());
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
