import { RELEASES_URL, type UpdateState } from '../../shared/update/types';

const CHECK_EVERY_MS = 6 * 60 * 60_000;
const RESTART_WAIT_MS = 120_000;

/** The parts of electron-updater's autoUpdater that the app uses. */
export interface Updater {
  autoDownload: boolean;
  checkForUpdates(): Promise<{ downloadPromise?: Promise<unknown> | null } | null>;
  quitAndInstall(): void;
  on(
    event: 'update-available' | 'update-downloaded',
    run: (info: { version: string }) => void,
  ): void;
  on(event: 'update-not-available', run: () => void): void;
  on(event: 'error', run: (err: Error) => void): void;
}

export interface UpdateServiceDeps {
  /** Null in development. */
  updater: Updater | null;
  /** macOS only installs updates of signed apps, so there the user downloads them. */
  canInstall: boolean;
  /** Starts no new posts while true. */
  holdPosts: (hold: boolean) => void;
  /** Resolves when no post is on its way. */
  postsDone: () => Promise<void>;
  /** Something else must not be interrupted. */
  isBusy: () => boolean;
  openExternal: (url: string) => Promise<void>;
  onChanged: () => void;
  warn?: (message: string) => void;
}

export interface UpdateService {
  getState(): UpdateState;
  /** Checks now and every 6 hours. */
  start(): void;
  stop(): void;
  /** The user asked for a check and sees how it ends. */
  check(): Promise<void>;
  /** The button of the banner: opens the download page, or restarts and installs. */
  apply(): Promise<void>;
  dismiss(): void;
}

export function createUpdateService(deps: UpdateServiceDeps): UpdateService {
  const { updater, canInstall, holdPosts, postsDone, isBusy, openExternal, onChanged } = deps;
  const { warn = console.warn } = deps;
  let state: UpdateState = {
    ...{ enabled: updater !== null, checking: false, result: null },
    ...{ version: null, banner: null, restart: null },
  };
  let announced: string | null = null;
  let warned = false;
  let timer: NodeJS.Timeout | undefined;
  let applyToken = 0;

  const change = (next: Partial<UpdateState>): void => {
    state = { ...state, ...next };
    onChanged();
  };
  /** Shows the banner once for each version. */
  const announce = (banner: 'available' | 'ready', version: string): void => {
    if (announced === version) return;
    announced = version;
    change({ banner, version });
  };
  /** One failure can arrive as a rejection and as an event. */
  const failed = (err: unknown): void => {
    // The rest of the message can be a whole answer of the server.
    if (!warned) warn(`Update check failed: ${String(err).split('\n', 1)[0]}`);
    warned = true;
    if (state.restart === 'waiting') {
      applyToken += 1;
      holdPosts(false);
      change({ restart: null });
    }
    if (state.checking) change({ checking: false, result: 'failed' });
  };

  if (updater) {
    updater.autoDownload = canInstall;
    updater.on('error', failed);
    updater.on('update-not-available', () => {
      if (state.checking) change({ checking: false, result: 'current' });
    });
    updater.on('update-available', ({ version }) => {
      if (state.checking) change({ checking: false, result: 'available', version });
      if (!canInstall) announce('available', version);
    });
    updater.on('update-downloaded', ({ version }) => announce('ready', version));
  }

  const run = async (): Promise<void> => {
    warned = false;
    try {
      const found = await updater?.checkForUpdates();
      found?.downloadPromise?.catch(failed);
    } catch (err) {
      failed(err);
    }
  };

  return {
    getState: () => state,
    start() {
      if (!updater) return;
      void run();
      timer = setInterval(() => void run(), CHECK_EVERY_MS);
    },
    stop: () => clearInterval(timer),
    async check() {
      if (!updater || state.checking) return;
      change({ checking: true, result: null });
      await run();
      if (state.checking) change({ checking: false, result: state.result ?? 'failed' });
    },
    async apply() {
      const { banner, version } = state;
      if (banner === 'available') return openExternal(`${RELEASES_URL}/tag/v${version}`);
      if (banner !== 'ready' || state.restart === 'waiting') return;
      if (isBusy()) return change({ restart: 'busy' });
      const token = ++applyToken;
      change({ restart: 'waiting' });
      holdPosts(true);
      let timeout: NodeJS.Timeout | undefined;
      const inTime = await Promise.race([
        postsDone().then(() => true),
        new Promise<boolean>((done) => {
          timeout = setTimeout(() => done(false), RESTART_WAIT_MS);
        }),
      ]);
      clearTimeout(timeout);
      if (token !== applyToken) return;
      if (inTime && !isBusy()) return updater?.quitAndInstall();
      holdPosts(false);
      change({ restart: 'busy' });
    },
    dismiss() {
      if (state.restart === 'waiting') {
        applyToken += 1;
        holdPosts(false);
      }
      change({ banner: null, restart: null });
    },
  };
}
