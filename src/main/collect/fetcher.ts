import { setTimeout as delay } from 'node:timers/promises';
import type { Account } from '../../shared/accounts/types';
import type { Bookmark } from '../../shared/browser/bookmarks';
import type {
  BookmarkState,
  Fetch,
  FetchAction,
  FetchItem,
  FetchReason,
} from '../../shared/collect/fetch';
import {
  chooseTop,
  createPostList,
  DEFAULT_PERCENT,
  isScannable,
  scanUrl,
  sourceUrl,
} from '../../shared/collect/scan';
import type { SamplePlatform } from '../../shared/samples/types';
import { CodedError } from '../ipc/result';
import { OPEN_MS, PAUSE_MS, readToEnd, type PostList, type ReaderDeps } from './reader';
import type { CollectRepository, RunInput, Source, StoredPost } from './repository';
import { saveAsSamples, type SaveDeps } from './save';

export interface FetcherDeps extends ReaderDeps, SaveDeps {
  repository: CollectRepository;
  /** Oldest first. */
  accounts: () => Pick<Account, 'id' | 'name' | 'platform' | 'partition'>[];
  bookmarks: () => Bookmark[];
  /** Ids of accounts and bookmarks that the user left out. */
  excluded: () => string[];
  /** Opens the address in the account's tab. */
  open: (accountId: string, url: string) => Promise<void>;
  hasTab: (accountId: string) => boolean;
  closeTab: (accountId: string) => void;
  isLoggedIn: (accountId: string) => Promise<boolean>;
  /** The user is posting with this account. */
  isInUse: (accountId: string) => boolean;
  /** The user scans a page, or has not decided about its posts. */
  isScanOpen: () => boolean;
  onChanged: () => void;
  /** Samples were added or changed. */
  onSaved: () => void;
}

export interface Fetcher {
  get(): Fetch | null;
  isRunning(): boolean;
  /** Reads the bookmarks of all accounts. Goes on in the background. */
  start(): void;
  /** Reads again what failed for one account. */
  retry(accountId: string): void;
  run(action: FetchAction): void;
  bookmarkStates(): BookmarkState[];
}

/** So many known posts in a row mean that the new ones end here. Pinned posts are fewer. */
const KNOWN_IN_A_ROW = 10;
/** The page may send the visitor on to its real address; then it is opened once more. */
const OPENINGS = 2;

interface Target {
  input: RunInput;
  /** Null if the page was never read. */
  source: Source | null;
  list: PostList;
}

/** Gets the new posts of all bookmarks, one page after the other. */
export function createFetcher(deps: FetcherDeps): Fetcher {
  const { repository, samples, pageOf, onChanged, onSaved, logError } = deps;
  const pauseMs = deps.pauseMs ?? PAUSE_MS;
  let state: Fetch | null = null;
  /** The page that is being read. */
  let current: { item: FetchItem; target: Target } | null = null;
  /** Raised to end the loop that is running. */
  let turn = 0;

  const isRunning = (): boolean => state !== null && state.status !== 'done';
  const wait = (waiting: boolean): void => {
    if (!state || state.waiting === waiting) return;
    state.waiting = waiting;
    onChanged();
  };
  const isPaused = (): boolean => state?.status === 'paused';

  /** Saves what was read. Only a page that was read to its end counts as known. */
  const save = (item: FetchItem, { input, source, list }: Target, complete: boolean): void => {
    if (list.posts.length === 0) return;
    const chosen = source
      ? // Known posts only get their new numbers, if they are in the library.
        list.posts.filter(
          (post) =>
            !repository.isKnown(source.id, post) ||
            samples.findSame(post.platform, post.text) !== null,
        )
      : chooseTop(list.posts, DEFAULT_PERCENT).chosen;
    const saved = samples.transaction(() => {
      if (!complete) return saveAsSamples(deps, chosen);
      const run = repository.start(input);
      repository.savePosts(run, list.posts);
      const result = saveAsSamples(deps, chosen);
      repository.finish(run, result.ids);
      return result;
    });
    item.added += saved.added;
    item.unsaved = saved.unsaved;
    onSaved();
  };

  /** Opens the bookmark and finds out what is known about its page. */
  const openItem = async (item: FetchItem): Promise<Omit<Target, 'list'> | FetchReason> => {
    const { accountId, url } = item;
    const platform = deps.accounts().find(({ id }) => id === accountId)?.platform;
    if (!platform || platform === 'instagram') return 'unavailable';
    await Promise.race([deps.open(accountId, scanUrl(platform, url)), delay(OPEN_MS)]);
    const shown = pageOf(accountId);
    if (shown?.blocked || (shown && !(await deps.isLoggedIn(accountId)))) return 'login';
    if (!shown || !isScannable(platform, shown.url)) return 'unavailable';
    const pageUrl = scanUrl(platform, shown.url);
    const known = repository.source(platform, pageUrl);
    const source = known && known.known > 0 ? known : null;
    return {
      source,
      input: {
        ...{ accountId, platform, url: pageUrl, pageName: item.name },
        ...{ percent: source ? 100 : DEFAULT_PERCENT, max: null },
      },
    };
  };

  /** Reads one bookmark. Returns why it failed, or null. */
  const read = async (
    item: FetchItem,
    isEnded: () => boolean,
    readUrls: Set<string>,
  ): Promise<FetchReason | null> => {
    const list: PostList = createPostList<StoredPost>();
    for (let opening = 1; opening <= OPENINGS; opening++) {
      if (deps.isInUse(item.accountId)) return 'inUse';
      const opened = await openItem(item);
      if (isEnded()) return 'stopped';
      if (typeof opened === 'string') {
        if (list.posts.length > 0 && current) save(item, current.target, false);
        return opened;
      }
      const { input, source } = opened;
      const key = sourceUrl(input.url);
      if (readUrls.has(key)) return 'same';
      const target = { input, source, list };
      current = { item, target };
      item.first = source === null;
      onChanged();

      const inARow = Math.min(KNOWN_IN_A_ROW, source?.known ?? 0);
      const outcome = await readToEnd(deps, {
        ...{ accountId: item.accountId, url: input.url, list, max: null, isEnded },
        isHeld: isPaused,
        isEnough: () =>
          source !== null &&
          list.posts.length >= inARow &&
          list.posts.slice(-inARow).every((post) => repository.isKnown(source.id, post)),
        onPosts: () => (item.read = list.posts.length),
        ...{ onStep: onChanged, onWaiting: wait },
      });
      if (outcome === 'ended') return 'stopped';
      if (outcome === 'moved' && opening < OPENINGS && !deps.isInUse(item.accountId)) continue;
      const complete = outcome === 'end' && list.posts.length > 0;
      save(item, target, complete);
      if (complete) {
        readUrls.add(key);
        return null;
      }
      if (outcome === 'login' || outcome === 'error') return outcome;
      return deps.isInUse(item.accountId) ? 'inUse' : 'unavailable';
    }
    return 'unavailable';
  };

  const end = (item: FetchItem, status: FetchItem['status'], reason: FetchReason | null): void => {
    Object.assign(item, { status, reason });
  };

  const loop = async (fetch: Fetch): Promise<void> => {
    const mine = ++turn;
    const isEnded = (): boolean => mine !== turn;
    /** Addresses of pages that this pass has read. */
    const readUrls = new Set(
      fetch.items.filter(({ status }) => status === 'done').map(({ url }) => sourceUrl(url)),
    );
    /** The account whose tab was opened only for this. */
    let ownTab: string | null = null;
    const closeOwnTab = (next: string | null): void => {
      if (ownTab === null || ownTab === next) return;
      if (!deps.isInUse(ownTab)) deps.closeTab(ownTab);
      ownTab = null;
    };

    for (const item of fetch.items) {
      if (item.status !== 'waiting') continue;
      while (isPaused() && !isEnded()) await delay(pauseMs);
      if (isEnded()) return;
      const { accountId } = item;
      if (readUrls.has(sourceUrl(item.url))) {
        end(item, 'skipped', 'same');
        continue;
      }
      item.status = 'running';
      onChanged();
      const isNewTab = !deps.hasTab(accountId);
      let reason: FetchReason | null;
      try {
        reason = await read(item, isEnded, readUrls);
      } catch (err) {
        logError(`Getting new posts failed: ${String(err)}`);
        reason = 'error';
      }
      // Stopping has ended everything already.
      if (isEnded()) return;
      current = null;
      closeOwnTab(accountId);
      if (isNewTab && deps.hasTab(accountId)) ownTab = accountId;
      if (reason === null) {
        end(item, 'done', null);
        readUrls.add(sourceUrl(item.url));
      } else end(item, reason === 'same' || reason === 'inUse' ? 'skipped' : 'failed', reason);
      if (reason === 'login' || reason === 'inUse') {
        // The user needs the tab.
        ownTab = null;
        for (const other of fetch.items) {
          if (other.accountId !== accountId || other.status !== 'waiting') continue;
          end(other, 'skipped', reason === 'login' ? 'accountStopped' : 'inUse');
        }
      }
      wait(false);
      onChanged();
      await delay(pauseMs);
    }
    if (isEnded()) return;
    closeOwnTab(null);
    fetch.status = 'done';
    onChanged();
  };

  const go = (fetch: Fetch): void => {
    state = fetch;
    onChanged();
    void loop(fetch).catch((err: unknown) => {
      logError(`Getting new posts stopped: ${String(err)}`);
      if (state === fetch) stop();
    });
  };

  const stop = (): void => {
    if (!state) return;
    turn++;
    const interrupted = current;
    current = null;
    for (const item of state.items) {
      if (item.status === 'waiting' || item.status === 'running') end(item, 'skipped', 'stopped');
    }
    Object.assign(state, { status: 'done', waiting: false });
    onChanged();
    // Kept in the library, but the page is read from its top next time.
    if (interrupted) save(interrupted.item, interrupted.target, false);
    onChanged();
  };

  const checkFree = (): void => {
    if (isRunning() || deps.isScanOpen()) throw new CodedError('SCAN_BUSY', 'A scan is open');
  };

  return {
    get: () => state,
    isRunning,

    start() {
      checkFree();
      const excluded = new Set(deps.excluded());
      // An account without a partition has no pages that the app can open.
      const accounts = deps
        .accounts()
        .filter(({ id, partition }) => partition !== null && !excluded.has(id));
      const bookmarks = deps.bookmarks();
      const items: FetchItem[] = [];
      const left: Fetch['left'] = [];
      for (const { id: accountId, name, platform } of accounts) {
        const readable = bookmarks.filter(
          (bookmark) => bookmark.accountId === accountId && canRead(platform, bookmark.url),
        );
        if (readable.length === 0) left.push({ accountId, name, platform });
        for (const bookmark of readable) {
          if (excluded.has(bookmark.id)) continue;
          items.push({
            ...{ bookmarkId: bookmark.id, accountId, name: bookmark.name, url: bookmark.url },
            ...{ status: 'waiting', reason: null, first: false, read: 0, added: 0, unsaved: [] },
          });
        }
      }
      if (items.length === 0) throw new CodedError('NOTHING_TO_FETCH', 'No bookmark to read');
      go({
        ...{ status: 'running', startedAt: new Date().toISOString() },
        ...{ waiting: false, items, left },
      });
    },

    retry(accountId) {
      checkFree();
      const items = state?.items.filter(
        (item) => item.accountId === accountId && item.status !== 'done' && item.reason !== 'same',
      );
      if (!state || !items || items.length === 0) {
        throw new CodedError('NOTHING_TO_FETCH', 'Nothing failed for this account');
      }
      for (const item of items) Object.assign(item, { status: 'waiting', reason: null, read: 0 });
      go(Object.assign(state, { status: 'running', waiting: false }));
    },

    run(action) {
      if (!state) return;
      if (action === 'close' && state.status === 'done') state = null;
      else if (action === 'pause' && state.status === 'running') state.status = 'paused';
      else if (action === 'resume' && state.status === 'paused') state.status = 'running';
      else if (action === 'stop' && state.status !== 'done') return stop();
      if (state) state.waiting = false;
      onChanged();
    },

    bookmarkStates() {
      const platforms = new Map(deps.accounts().map(({ id, platform }) => [id, platform]));
      return deps.bookmarks().map(({ id, accountId, url }) => {
        const platform = platforms.get(accountId);
        const readable = platform !== undefined && canRead(platform, url);
        return {
          bookmarkId: id,
          readable,
          readAt: readable ? (repository.source(platform, url)?.readAt ?? null) : null,
        };
      });
    },
  };
}

const canRead = (platform: Account['platform'], url: string): platform is SamplePlatform =>
  platform !== 'instagram' && isScannable(platform, url);
