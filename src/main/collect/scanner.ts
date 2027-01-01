import { setTimeout as delay } from 'node:timers/promises';
import { cleanAddress } from '../../shared/browser/bookmarks';
import {
  chooseTop,
  createPostList,
  isScannable,
  isScanOptions,
  scanUrl,
  shareOf,
  sourceUrl,
  type Scan,
  type ScanAction,
  type ScanOptions,
  type ScanReason,
} from '../../shared/collect/scan';
import { CodedError } from '../ipc/result';
import { answer, OPEN_MS, readToEnd, type ReaderDeps } from './reader';
import {
  countWithoutNumbers,
  type CollectRepository,
  type Run,
  type StoredPost,
} from './repository';
import { saveAsSamples, type SaveDeps } from './save';

export interface ScannerDeps extends ReaderDeps, SaveDeps {
  repository: CollectRepository;
  /** Opens the address in the account's tab. */
  open: (accountId: string, url: string) => Promise<void>;
  /** The app is getting new posts, which uses the same pages. */
  isBusy?: () => boolean;
  onChanged: () => void;
  /** Samples were added or changed. */
  onSaved: () => void;
}

export interface Scanner {
  get(): Scan | null;
  /** A scan is running, or waits for the user's decision. */
  isOpen(): boolean;
  start(accountId: string, options: ScanOptions): Promise<void>;
  run(action: ScanAction): Promise<void>;
}

/** Reads a page to its end, one scan at a time, and saves its best posts as samples. */
export function createScanner(deps: ScannerDeps): Scanner {
  const { repository, samples, pageOf, open, onChanged, onSaved, logError } = deps;

  let run: Run | null = null;
  let list = createPostList<StoredPost>();
  let state: Pick<Scan, 'status' | 'reason' | 'waiting' | 'result'> | null = null;
  /** Changes whenever a loop has to end. */
  let turn = 0;

  const unfinished = repository.unfinished();
  if (unfinished) {
    run = unfinished.run;
    list = createPostList(unfinished.posts);
    state = { status: 'stopped', reason: 'interrupted', waiting: false, result: null };
  }

  const set = (next: typeof state): void => {
    state = next;
    onChanged();
  };
  const stand = (status: 'paused' | 'stopped', reason: ScanReason): void => {
    turn++;
    set({ status, reason, waiting: false, result: null });
  };
  const wait = (waiting: boolean): void => {
    if (state && state.waiting !== waiting) set({ ...state, waiting });
  };

  /** Saves the best posts. Everything or nothing is written. */
  const finish = (current: Run): void => {
    const { read, chosen } = chooseTop(list.posts, current.percent);
    const { ids: _ids, ...saved } = samples.transaction(() => {
      const result = saveAsSamples(deps, chosen);
      repository.finish(current, result.ids);
      return result;
    });
    turn++;
    const withoutNumbers = countWithoutNumbers(list.posts);
    const result = { read, chosen: chosen.length, ...saved, withoutNumbers };
    set({ status: 'done', reason: null, waiting: false, result });
    onSaved();
  };

  const loop = async (current: Run, accountId: string): Promise<void> => {
    const mine = ++turn;
    const outcome = await readToEnd(deps, {
      ...{ accountId, url: current.url, list, max: current.max },
      isEnded: () => mine !== turn,
      onPosts: (posts) => repository.savePosts(current, posts),
      onStep: onChanged,
      onWaiting: wait,
    });
    if (outcome === 'end') finish(current);
    else if (outcome !== 'ended') stand('paused', outcome);
  };

  const go = async (current: Run, fromTop: boolean): Promise<void> => {
    const { accountId } = current;
    if (accountId === null) throw new CodedError('NOT_FOUND', 'The account was deleted');
    const mine = ++turn;
    set({ status: 'running', reason: null, waiting: false, result: null });
    const shown = pageOf(accountId);
    const isThere = shown && sourceUrl(shown.url) === sourceUrl(current.url);
    // A group may be open in another order.
    if (!isThere || (fromTop && scanUrl(shown.platform, shown.url) !== cleanAddress(shown.url))) {
      try {
        await Promise.race([open(accountId, current.url), delay(OPEN_MS)]);
      } catch (err) {
        if (mine === turn) stand('paused', 'error');
        throw err;
      }
    } else if (fromTop) {
      await answer(shown.page.evaluate('scrollTo(0, 0)')).catch(() => undefined);
    }
    if (mine !== turn) return;
    void loop(current, accountId).catch((err: unknown) => {
      logError(`Scan failed: ${String(err)}`);
      stand('paused', 'error');
    });
  };

  return {
    get: () =>
      run && state
        ? {
            ...{ id: run.id, accountId: run.accountId, platform: run.platform, url: run.url },
            ...{ pageName: run.pageName, percent: run.percent, max: run.max },
            ...state,
            read: list.posts.length,
            withoutNumbers: countWithoutNumbers(list.posts),
            wouldSave: shareOf(list.posts.length, run.percent),
          }
        : null,

    isOpen: () => state !== null && state.status !== 'done',

    async start(accountId, options) {
      if ((state && state.status !== 'done') || deps.isBusy?.())
        throw new CodedError('SCAN_BUSY', 'A scan is open');
      const shown = pageOf(accountId);
      if (!shown || shown.blocked || !isScannable(shown.platform, shown.url)) {
        throw new CodedError('PAGE_NOT_SCANNABLE', 'This page has no posts to scan');
      }
      if (!isScanOptions(options)) throw new CodedError('INVALID_SCAN', 'Invalid scan options');
      run = repository.start({
        ...{ accountId, platform: shown.platform, url: scanUrl(shown.platform, shown.url) },
        ...{ pageName: shown.title || shown.url, percent: options.percent, max: options.max },
      });
      list = createPostList();
      await go(run, true);
    },

    async run(action) {
      if (!run || !state) return;
      const { status } = state;
      if (action === 'pause' && status === 'running') stand('paused', 'user');
      else if (action === 'stop' && status !== 'done') stand('stopped', 'user');
      else if (action === 'resume' && (status === 'paused' || status === 'stopped')) {
        if (deps.isBusy?.()) throw new CodedError('SCAN_BUSY', 'New posts are being read');
        await go(run, false);
      } else if (action === 'save' && status === 'stopped') finish(run);
      else if (
        (action === 'discard' && status === 'stopped') ||
        (action === 'close' && status === 'done')
      ) {
        if (action === 'discard') repository.discard(run);
        run = null;
        list = createPostList();
        set(null);
      }
    },
  };
}
