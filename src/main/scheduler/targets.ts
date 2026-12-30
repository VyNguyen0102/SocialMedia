import { violationMessage, type VideoViolation } from '../../shared/media/video-rules';
import type { PostStatus } from '../../shared/posts/types';
import { checkSlot, nextFreeSlot } from '../../shared/scheduler/slots';
import { canSchedule, canTransition, canUnschedule } from '../../shared/scheduler/status';
import { canAssist, type AssistedOutcome } from '../../shared/assisted/types';
import type { ChangeResult, PublishResult, SkippedTarget } from '../../shared/scheduler/types';
import type { AccountsRepository } from '../accounts/repository';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

export interface Target {
  id: string;
  postId: string;
  accountId: string | null;
  accountName: string;
  status: PostStatus;
  /** ISO time in UTC. */
  scheduledAt: string | null;
  attempts: number;
  lastErrorCode: string | null;
  snoozedUntil: string | null;
}

/** Columns that can change together with the status. */
export type TargetValues = Partial<{
  scheduled_at: string | null;
  attempts: number;
  last_error_code: string | null;
  last_error: string | null;
  external_post_id: string | null;
  permalink: string | null;
  posted_at: string | null;
  posted_manually: number;
  assisted_from_status: PostStatus | null;
  snoozed_until: string | null;
}>;

export interface TargetsRepository {
  get(id: string): Target;
  /** Oldest scheduled time first. */
  listByStatus(status: PostStatus): Target[];
  /** Throws, and changes nothing, if the change is not allowed. */
  transition(id: string, to: PostStatus, values?: TargetValues): void;
  /**
   * Gives targets a time if it follows their account's queue rules. Moves made
   * earlier in the same call count. atomic: one refused target cancels all.
   */
  schedule(ids: string[], at: Date, options?: { atomic?: boolean }): ChangeResult;
  /** Like schedule, but leaves drafts alone. */
  reschedule(ids: string[], at: Date): ChangeResult;
  /** Puts each target after the last waiting post of its account. */
  addToQueue(ids: string[]): ChangeResult;
  unschedule(ids: string[]): ChangeResult;
  /** Makes scheduled targets of a post drafts if its videos no longer fit. */
  recheck(postId: string): void;
  /** The user starts to post by hand. The target counts as publishing meanwhile. */
  startAssisted(id: string): void;
  endAssisted(id: string, outcome: AssistedOutcome): void;
  /** Ends what was open when the app was closed. */
  cancelAllAssisted(): void;
  /** No reminder for a due target until then. */
  snooze(id: string, until: Date | null): void;
  /** Ends a publishing target and logs the attempt. Plans the next automatic retry. */
  recordResult(id: string, result: PublishResult): void;
}

export interface TargetsDeps {
  getDb: () => Db;
  accounts: Pick<AccountsRepository, 'getQueueRules'>;
  /** Problems that keep a target's videos from being published. */
  checkVideo?: (target: Target) => VideoViolation[];
  now?: () => Date;
  logError?: (message: string) => void;
}

const RETRY_MINUTES = [1, 5, 15];
const MINUTE = 60_000;
const COLUMNS = `id, post_id AS postId, account_id AS accountId, account_name AS accountName, status,
  scheduled_at AS scheduledAt, attempts, last_error_code AS lastErrorCode,
  snoozed_until AS snoozedUntil`;

class Rollback extends Error {}

export function createTargetsRepository({
  getDb,
  accounts,
  checkVideo = () => [],
  now = () => new Date(),
  logError = console.error,
}: TargetsDeps): TargetsRepository {
  const get = (id: string): Target => {
    const target = getDb()
      .prepare<[string], Target>(`SELECT ${COLUMNS} FROM post_targets WHERE id = ?`)
      .get(id);
    if (!target) throw new CodedError('NOT_FOUND', 'Post target not found');
    return target;
  };

  const write = (target: Target, status: PostStatus, values: TargetValues): void => {
    const time = now().toISOString();
    const all = {
      ...{ status, updated_at: time },
      ...(status !== target.status && { status_changed_at: time }),
      ...values,
    };
    const columns = Object.keys(all).map((column) => `${column} = ?`);
    const { changes } = getDb()
      .prepare(`UPDATE post_targets SET ${columns.join(', ')} WHERE id = ? AND status = ?`)
      .run(...Object.values(all), target.id, target.status);
    if (changes === 0) throw new Error(`Target ${target.id} changed meanwhile`);
  };

  const transition = (id: string, to: PostStatus, values: TargetValues = {}): void => {
    const target = get(id);
    if (!canTransition(target.status, to)) {
      throw new CodedError('INVALID_TRANSITION', `Invalid transition ${target.status} -> ${to}`);
    }
    write(target, to, values);
  };

  /** Times of the account's other posts that count for its queue rules. */
  const takenTimes = (accountId: string, exceptId: string): Date[] =>
    getDb()
      .prepare<[string, string], string | null>(
        `SELECT CASE status WHEN 'posted' THEN posted_at ELSE scheduled_at END FROM post_targets
         WHERE account_id = ? AND id <> ? AND status IN ('scheduled', 'publishing', 'due', 'posted')`,
      )
      .pluck()
      .all(accountId, exceptId)
      .flatMap((time) => (time === null ? [] : [new Date(time)]));

  /** Runs one change per target, all in one transaction. */
  const changeEach = (
    ids: string[],
    change: (target: Target) => Omit<SkippedTarget, 'id' | 'accountName'> | null,
    atomic = false,
  ): ChangeResult => {
    const result: ChangeResult = { changed: [], skipped: [] };
    const targets = [...new Set(ids)]
      .map(get)
      .sort(
        (a, b) =>
          (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? '') || a.id.localeCompare(b.id),
      );
    try {
      getDb().transaction(() => {
        for (const target of targets) {
          const refused = change(target);
          if (refused === null) result.changed.push(target.id);
          else {
            const { id, accountName } = target;
            result.skipped.push({ id, accountName, ...refused });
          }
        }
        if (atomic && result.skipped.length > 0) throw new Rollback();
      })();
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
      result.changed = [];
    }
    return result;
  };

  /** Plans a target at the time that pick returns, or refuses it. */
  const plan = (
    ids: string[],
    pick: (taken: Date[], rules: ReturnType<AccountsRepository['getQueueRules']>) => Date,
    { atomic = false, drafts = true } = {},
  ): ChangeResult =>
    changeEach(
      ids,
      (target) => {
        const { accountId, status } = target;
        if (!canSchedule(status) || (status === 'draft' && !drafts)) {
          return { reason: { code: 'WRONG_STATUS', status }, suggestedSlot: null };
        }
        if (accountId === null) return { reason: { code: 'NO_ACCOUNT' }, suggestedSlot: null };
        const violations = checkVideo(target);
        if (violations.length > 0) {
          return { reason: { code: 'VIDEO', violations }, suggestedSlot: null };
        }
        const rules = accounts.getQueueRules(accountId);
        const taken = takenTimes(accountId, target.id);
        const at = pick(taken, rules);
        const suggest = (from: Date): string => nextFreeSlot(from, taken, rules).toISOString();
        if (at.getTime() < now().getTime() - MINUTE) {
          return { reason: { code: 'PAST_TIME' }, suggestedSlot: suggest(now()) };
        }
        const problem = checkSlot(at, taken, rules);
        if (problem !== null) {
          return { reason: { code: problem, rules }, suggestedSlot: suggest(at) };
        }
        write(target, 'scheduled', {
          scheduled_at: at.toISOString(),
          snoozed_until: null,
          attempts: 0,
          last_error: null,
          last_error_code: null,
        });
        return null;
      },
      atomic,
    );

  return {
    get,
    listByStatus: (status) =>
      getDb()
        .prepare<[string], Target>(
          `SELECT ${COLUMNS} FROM post_targets WHERE status = ? ORDER BY scheduled_at, rowid`,
        )
        .all(status),
    transition,

    schedule: (ids, at, { atomic = false } = {}) => plan(ids, () => at, { atomic }),
    reschedule: (ids, at) => plan(ids, () => at, { drafts: false }),
    addToQueue: (ids) =>
      plan(ids, (taken, rules) => {
        const last = Math.max(now().getTime(), ...taken.map((time) => time.getTime()));
        return nextFreeSlot(new Date(last), taken, rules);
      }),
    unschedule: (ids) =>
      changeEach(ids, (target) => {
        const { status } = target;
        if (!canUnschedule(status)) {
          return { reason: { code: 'WRONG_STATUS', status }, suggestedSlot: null };
        }
        write(target, 'draft', {
          scheduled_at: null,
          attempts: 0,
          last_error: null,
          last_error_code: null,
        });
        return null;
      }),

    startAssisted(id) {
      const target = get(id);
      if (!canAssist(target.status)) {
        throw new CodedError('INVALID_TRANSITION', `Cannot start from ${target.status}`);
      }
      write(target, 'publishing', { assisted_from_status: target.status });
    },
    endAssisted(id, outcome) {
      const target = get(id);
      const from = getDb()
        .prepare<[string], PostStatus | null>(
          'SELECT assisted_from_status FROM post_targets WHERE id = ?',
        )
        .pluck()
        .get(id);
      if (!from) throw new CodedError('INVALID_TRANSITION', 'Not posting by hand');
      const values: TargetValues = { assisted_from_status: null, snoozed_until: null };
      if (outcome === 'cancelled') write(target, from, { assisted_from_status: null });
      else if (outcome === 'skipped') write(target, 'skipped', values);
      else {
        const posted_at = now().toISOString();
        write(target, 'posted', { ...values, posted_at, posted_manually: 1 });
      }
    },
    cancelAllAssisted() {
      getDb()
        .prepare(
          `UPDATE post_targets SET status = assisted_from_status, assisted_from_status = NULL
           WHERE status = 'publishing' AND assisted_from_status IS NOT NULL`,
        )
        .run();
    },
    snooze(id, until) {
      const target = get(id);
      if (target.status !== 'due') {
        throw new CodedError('INVALID_TRANSITION', `Cannot snooze a ${target.status} post`);
      }
      write(target, 'due', { snoozed_until: until?.toISOString() ?? null });
    },

    recheck(postId) {
      const waiting = getDb()
        .prepare<[string], Target>(
          `SELECT ${COLUMNS} FROM post_targets WHERE post_id = ? AND status = 'scheduled'`,
        )
        .all(postId);
      for (const target of waiting) {
        const violations = checkVideo(target);
        if (violations.length === 0) continue;
        const message = violations.map(violationMessage).join('; ');
        write(target, 'draft', { scheduled_at: null, last_error: message });
        logError(`Post for ${target.accountName} is a draft again: ${message}`);
      }
    },

    recordResult(id, result) {
      getDb().transaction(() => {
        const { accountName, attempts } = get(id);
        const time = now();
        if (result.ok) {
          transition(id, 'posted', {
            posted_at: time.toISOString(),
            external_post_id: result.postId,
            permalink: result.permalink,
            last_error: null,
            last_error_code: null,
          });
        } else {
          transition(id, 'failed', {
            attempts: result.retryAfterMs === undefined ? attempts + 1 : attempts,
            last_error: result.message,
            last_error_code: result.code,
          });
          const minutes = result.retryable ? RETRY_MINUTES[attempts] : undefined;
          const delay = result.retryAfterMs ?? (minutes && minutes * MINUTE);
          if (delay !== undefined) {
            const next = new Date(time.getTime() + delay);
            transition(id, 'scheduled', { scheduled_at: next.toISOString() });
          }
        }
        getDb()
          .prepare(
            `INSERT INTO publish_attempts
               (target_id, account_name, attempted_at, result, error_code, error_message)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            ...[id, accountName, time.toISOString(), result.ok ? 'posted' : 'failed'],
            ...(result.ok ? [null, null] : [result.code, result.message]),
          );
      })();
    },
  };
}
