import { titleText } from '../../shared/posts/rules';
import type { PostStatus } from '../../shared/posts/types';
import {
  STATUS_FILTERS,
  STATUS_PAGE_SIZE,
  UNKNOWN_RESULT,
  type ChangeResult,
  type PublishAttempt,
  type StatusFilter,
  type TargetPage,
  type TargetRow,
} from '../../shared/scheduler/types';
import { needsAttention } from '../../shared/accounts/types';
import type { AccountsRepository } from '../accounts/repository';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';
import type { TargetsRepository } from './targets';

export interface StatusView {
  list(filter: StatusFilter, offset: number): TargetPage;
  /** Targets with a time in this range, for the calendar. */
  between(from: string, to: string): TargetRow[];
  /** Newest first. */
  log(targetId: string): PublishAttempt[];
  /** Plans a failed target for now. confirmed: it may be on the page already. */
  retry(targetId: string, confirmed: boolean): ChangeResult;
  /** Removes draft targets. Their posts stay. */
  deleteDrafts(ids: string[]): ChangeResult;
  /** The address of a published post, if it is safe to open. */
  permalink(targetId: string): string;
  /** The address of the page that a target belongs to. */
  pageUrl(targetId: string): string;
}

export interface StatusViewDeps {
  getDb: () => Db;
  targets: TargetsRepository;
  accounts: Pick<AccountsRepository, 'get'>;
  isPaused: () => boolean;
  now?: () => Date;
}

type Row = Omit<TargetRow, 'title' | 'hasPermalink'> & {
  text: string;
  link: string;
  permalink: string | null;
};

const TIME = "CASE t.status WHEN 'posted' THEN t.posted_at ELSE t.scheduled_at END";
const SELECT = `SELECT t.id, t.post_id AS postId, t.account_id AS accountId,
  t.account_name AS accountName, t.account_platform AS platform, t.status, ${TIME} AS time, t.last_error AS lastError,
  t.last_error_code AS lastErrorCode, t.permalink, p.text, p.link
  FROM post_targets t JOIN posts p ON p.id = t.post_id`;

const ORDER: Record<StatusFilter, string> = {
  all: 't.updated_at DESC',
  draft: 't.updated_at DESC',
  skipped: 't.updated_at DESC',
  scheduled: 't.scheduled_at',
  due: 't.scheduled_at',
  overdue: 't.scheduled_at',
  posted: 't.posted_at DESC',
  failed: '(SELECT MAX(attempted_at) FROM publish_attempts WHERE target_id = t.id) DESC',
};

const OPEN_HOSTS = ['facebook.com', 'instagram.com', 'threads.net', 'threads.com'];

export function isPostAddress(address: string | null): address is string {
  if (address === null || !URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  return (
    protocol === 'https:' &&
    OPEN_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))
  );
}

const toRow = ({ text, link, permalink, ...row }: Row): TargetRow => ({
  ...row,
  title: titleText({ text, link }),
  hasPermalink: permalink !== null,
});

function statusesOf(filter: StatusFilter): PostStatus[] {
  if (filter === 'all') return [];
  return filter === 'scheduled' ? ['scheduled', 'publishing'] : [filter];
}

export function createStatusView({
  getDb,
  targets,
  accounts,
  isPaused,
  now = () => new Date(),
}: StatusViewDeps): StatusView {
  const countAll = (): TargetPage['counts'] => {
    const found = getDb()
      .prepare<[], { status: PostStatus; count: number }>(
        'SELECT status, COUNT(*) AS count FROM post_targets GROUP BY status',
      )
      .all();
    const count = (filter: StatusFilter): number =>
      found
        .filter(({ status }) => filter === 'all' || statusesOf(filter).includes(status))
        .reduce((sum, entry) => sum + entry.count, 0);
    return Object.fromEntries(STATUS_FILTERS.map((f) => [f, count(f)])) as TargetPage['counts'];
  };

  return {
    list(filter, offset) {
      const statuses = statusesOf(filter);
      const where =
        statuses.length === 0 ? '' : `WHERE t.status IN (${statuses.map(() => '?').join(', ')})`;
      const rows = getDb()
        .prepare<(string | number)[], Row>(
          `${SELECT} ${where} ORDER BY ${ORDER[filter]}, t.rowid LIMIT ? OFFSET ?`,
        )
        .all(...statuses, STATUS_PAGE_SIZE, offset);
      return { rows: rows.map(toRow), counts: countAll() };
    },

    between: (from, to) =>
      getDb()
        .prepare<[string, string], Row>(
          `${SELECT} WHERE t.status NOT IN ('draft', 'skipped') AND ${TIME} >= ? AND ${TIME} < ?
           ORDER BY ${TIME}, t.rowid`,
        )
        .all(from, to)
        .map(toRow),

    log: (targetId) =>
      getDb()
        .prepare<[string], PublishAttempt>(
          `SELECT id, attempted_at AS attemptedAt, result, error_code AS errorCode,
             error_message AS errorMessage
           FROM publish_attempts WHERE target_id = ? ORDER BY attempted_at DESC, id DESC`,
        )
        .all(targetId),

    retry(targetId, confirmed) {
      const target = targets.get(targetId);
      if (target.status !== 'failed') {
        throw new CodedError('INVALID_TRANSITION', `Cannot retry a ${target.status} post`);
      }
      if (target.accountId !== null && needsAttention(accounts.get(target.accountId))) {
        throw new CodedError('RECONNECT_REQUIRED', 'The account has to be connected again');
      }
      if (isPaused()) throw new CodedError('SCHEDULER_PAUSED', 'The scheduler is paused');
      if (target.lastErrorCode === UNKNOWN_RESULT && !confirmed) {
        throw new CodedError('CONFIRM_REQUIRED', 'The post may already be live');
      }
      return targets.schedule([targetId], now());
    },

    deleteDrafts(ids) {
      const result: ChangeResult = { changed: [], skipped: [] };
      const db = getDb();
      db.transaction(() => {
        for (const id of new Set(ids)) {
          const { status, accountName } = targets.get(id);
          if (status === 'draft') {
            db.prepare('DELETE FROM post_targets WHERE id = ?').run(id);
            result.changed.push(id);
          } else {
            const reason = { code: 'WRONG_STATUS', status } as const;
            result.skipped.push({ id, accountName, reason, suggestedSlot: null });
          }
        }
      })();
      return result;
    },

    permalink(targetId) {
      targets.get(targetId);
      const address = getDb()
        .prepare<[string], string | null>('SELECT permalink FROM post_targets WHERE id = ?')
        .pluck()
        .get(targetId);
      if (!isPostAddress(address ?? null)) {
        throw new CodedError('INVALID_PERMALINK', 'No safe address for this post');
      }
      return address as string;
    },

    pageUrl(targetId) {
      const { platform, externalId, name, authMode } = accounts.get(
        targets.get(targetId).accountId ?? '',
      );
      // The user chose the name of a browser account, so it is not in the address.
      if (platform !== 'facebook' && authMode === 'browser') {
        return `https://www.${platform}.com/`;
      }
      if (platform === 'instagram') return `https://www.instagram.com/${encodeURIComponent(name)}/`;
      if (platform === 'threads') return `https://www.threads.com/@${encodeURIComponent(name)}`;
      return `https://www.facebook.com/${encodeURIComponent(externalId ?? '')}`;
    },
  };
}
