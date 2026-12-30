import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Account } from '../../shared/accounts/types';
import {
  canAssist,
  type AssistedInfo,
  type AssistedOutcome,
  type AssistedProblem,
  type AssistedStop,
} from '../../shared/assisted/types';
import type { AccountsRepository } from '../accounts/repository';
import { CodedError } from '../ipc/result';
import { withLink } from '../../shared/platforms/limits';
import type { PostContent } from '../posts/resolve-content';
import type { TargetsRepository } from '../scheduler/targets';
import { attach, fill, open } from './automation';
import { orderedFiles, type FallbackFile, type FallbackFolders } from './fallback';
import type { Page } from './page';
import type { Selectors } from './selectors';

export interface AssistedService {
  /** Fills in a post on the account's website, or shows the one that is there already. */
  start(targetId: string): void;
  list(): AssistedInfo[];
  finish(targetId: string, outcome: AssistedOutcome): void;
  /** The account's tab was closed. */
  tabClosed(accountId: string): void;
}

export interface AssistedServiceDeps {
  targets: Pick<TargetsRepository, 'get' | 'startAssisted' | 'endAssisted'>;
  accounts: Pick<AccountsRepository, 'get'>;
  getContent: (postId: string, account: Account) => PostContent;
  /** Shows the account's tab and loads the website's first page. */
  openPage: (
    accountId: string,
  ) => { page: Page; getUrl: () => string } | Promise<{ page: Page; getUrl: () => string }>;
  /** Brings the account's tab to the front. */
  showPage: (accountId: string) => void;
  loadSelectors: () => { selectors: Selectors; invalid: boolean };
  folders: FallbackFolders;
  mediaFolder: string;
  copyText: (text: string) => void;
  openFolder: (path: string) => void;
  setAccountStatus: (accountId: string, status: 'logged_out' | 'checkpoint') => void;
  onChanged: () => void;
  timeoutMs?: number;
  logError?: (message: string) => void;
}

const TIMEOUT_MS = 20_000;

class StoppedError extends Error {
  constructor(readonly stop: AssistedStop) {
    super(stop);
  }
}

/** The user ended the flow while it was working. */
class EndedError extends Error {}

function stopFor(url: string): AssistedStop | null {
  const path = URL.canParse(url) ? new URL(url).pathname : '';
  if (/^\/login(\/|\.php|$)/.test(path)) return 'LOGGED_OUT';
  return /\/checkpoint(\/|$)/.test(path) ? 'CHECKPOINT' : null;
}

export function createAssistedService({
  targets,
  accounts,
  getContent,
  openPage,
  showPage,
  loadSelectors,
  folders,
  mediaFolder,
  copyText,
  openFolder,
  setAccountStatus,
  onChanged,
  timeoutMs = TIMEOUT_MS,
  logError = console.error,
}: AssistedServiceDeps): AssistedService {
  /** At most one per account. */
  const flows = new Map<string, AssistedInfo>();

  const run = async (flow: AssistedInfo, account: Account): Promise<void> => {
    const { targetId, accountId } = flow;
    const content = getContent(targets.get(targetId).postId, account);
    const text = withLink(content, '\n\n');
    const files = orderedFiles(content.media.map(({ filePath }) => join(mediaFolder, filePath)));
    const { page, getUrl } = await openPage(accountId);
    const { selectors, invalid } = loadSelectors();
    flow.selectorsInvalid = invalid;
    const check = (): void => {
      if (flows.get(accountId) !== flow) throw new EndedError();
      const stop = stopFor(getUrl());
      if (stop) throw new StoppedError(stop);
    };
    const options = { timeoutMs, check };

    const exists = await Promise.all(
      files.map(({ path }) =>
        stat(path).then(
          (s) => s.isFile(),
          () => false,
        ),
      ),
    );
    const present = files.filter((_file, index) => exists[index]);
    const missing = files.filter((_file, index) => !exists[index]);
    /** Puts what the app could not fill in where the user can take it. */
    const handOver = async (problem: AssistedProblem, failed: FallbackFile[]): Promise<void> => {
      check();
      flow.problem = problem;
      flow.missingFiles = failed.map(({ name }) => name);
      if (problem !== 'MEDIA') copyText(text);
      if (present.length === 0) return;
      const folder = await folders.create(targetId, present);
      if (flows.get(accountId) === flow) openFolder(folder);
      else await folders.remove(targetId);
    };

    if (!(await open(page, selectors, options))) await handOver('COMPOSER', missing);
    else if (!(await fill(page, selectors, text, options))) await handOver('TEXT', missing);
    else if (files.length > 0) {
      const attached =
        present.length > 0 &&
        (await attach(
          page,
          selectors,
          present.map(({ path }) => path),
          options,
        ).catch((err: unknown) => {
          check();
          logError(`Could not attach files: ${String(err)}`);
          return false;
        }));
      if (!attached) await handOver('MEDIA', files);
      else if (missing.length > 0) await handOver('MEDIA', missing);
    }
    check();
    flow.phase = 'review';
    onChanged();
  };

  const stopFlow = (flow: AssistedInfo, err: unknown): void => {
    if (err instanceof EndedError || flows.get(flow.accountId) !== flow) return;
    flow.stop = err instanceof StoppedError ? err.stop : 'ERROR';
    if (flow.stop === 'ERROR') logError(`Assisted posting stopped: ${String(err)}`);
    else setAccountStatus(flow.accountId, flow.stop === 'CHECKPOINT' ? 'checkpoint' : 'logged_out');
    flow.phase = 'stopped';
    targets.endAssisted(flow.targetId, 'cancelled');
    folders
      .remove(flow.targetId)
      .catch((removeErr: unknown) => logError(`Could not remove a folder: ${String(removeErr)}`));
    onChanged();
  };

  const end = (flow: AssistedInfo, outcome: AssistedOutcome): void => {
    if (flow.phase !== 'stopped') targets.endAssisted(flow.targetId, outcome);
    flows.delete(flow.accountId);
    folders
      .remove(flow.targetId)
      .catch((err: unknown) => logError(`Could not remove a folder: ${String(err)}`));
    onChanged();
  };

  return {
    start(targetId) {
      const target = targets.get(targetId);
      const account = accounts.get(target.accountId ?? '');
      const current = flows.get(account.id);
      if (current && current.phase !== 'stopped') {
        current.busy = current.targetId !== targetId;
        showPage(account.id);
        onChanged();
        return;
      }
      if (account.authMode !== 'browser' || !canAssist(target.status)) {
        throw new CodedError('INVALID_TRANSITION', `Cannot start from ${target.status}`);
      }
      if (account.status === 'logged_out' || account.status === 'checkpoint') {
        const code = account.status === 'checkpoint' ? 'ACCOUNT_CHECKPOINT' : 'ACCOUNT_LOGGED_OUT';
        throw new CodedError(code, `The account is ${account.status}`);
      }
      targets.startAssisted(targetId);
      const flow: AssistedInfo = {
        ...{ targetId, accountId: account.id, phase: 'working', problem: null, missingFiles: [] },
        ...{ stop: null, busy: false, selectorsInvalid: false },
      };
      flows.set(account.id, flow);
      showPage(account.id);
      onChanged();
      run(flow, account).catch((err: unknown) => stopFlow(flow, err));
    },
    list: () => [...flows.values()],
    finish(targetId, outcome) {
      const flow = [...flows.values()].find((item) => item.targetId === targetId);
      if (flow) end(flow, outcome);
    },
    tabClosed(accountId) {
      const flow = flows.get(accountId);
      if (flow) end(flow, 'cancelled');
    },
  };
}
