import type { Account } from '../../shared/accounts/types';
import type { PublishResult } from '../../shared/scheduler/types';
import type { AccountsRepository } from '../accounts/repository';
import { unknownResult } from '../platforms/requests';
import type { Target, TargetsRepository } from './targets';

const TICK_MS = 30_000;
/** After this time, a post by hand is no longer due. */
const DUE_MS = 24 * 60 * 60_000;
/** Later than this, the user decides whether a post still goes out. */
const LATE_MS = 5 * 60_000;

export interface SchedulerDeps {
  targets: TargetsRepository;
  accounts: Pick<AccountsRepository, 'get'>;
  /** Publishes a claimed target of a page. */
  publish: (target: Target, account: Account) => Promise<PublishResult>;
  /** A target of a personal profile waits for the user. */
  onDue: (target: Target) => void;
  /** A target failed and is not tried again. */
  onFailed: (target: Target, message: string) => void;
  onChanged: () => void;
  isPaused: () => boolean;
  now?: () => Date;
  logError?: (message: string) => void;
}

export interface Scheduler {
  /** Cleans up after the last run, then checks for work now and every 30 seconds. */
  start(): void;
  stop(): void;
  /** Starts everything that is due. */
  tick(): void;
  /** Publishes an overdue target, or makes it due on a personal profile. */
  postNow(targetId: string): void;
  skip(targetId: string): void;
  /** Reminds again after some minutes. */
  snooze(targetId: string, minutes: number): void;
  /** Resolves when no post is being published. */
  idle(): Promise<void>;
}

export function createScheduler({
  targets,
  accounts,
  publish,
  onDue,
  onFailed,
  onChanged,
  isPaused,
  now = () => new Date(),
  logError = console.error,
}: SchedulerDeps): Scheduler {
  const running = new Set<Promise<void>>();
  let timer: NodeJS.Timeout | undefined;

  const run = async (target: Target, account: Account): Promise<void> => {
    let result: PublishResult;
    try {
      result = await publish(target, account);
    } catch (err) {
      // Nobody knows how far it came, so it must not be repeated.
      logError(`Publishing to ${account.name} failed: ${String(err)}`);
      result = unknownResult;
    }
    targets.recordResult(target.id, result);
    if (!result.ok && targets.get(target.id).status === 'failed') onFailed(target, result.message);
    onChanged();
  };

  /** The status change claims the target: a second attempt to start it fails. */
  const dispatch = (target: Target, account: Account): void => {
    if (account.authMode === 'browser') {
      const values = target.status === 'overdue' ? { scheduled_at: now().toISOString() } : {};
      targets.transition(target.id, 'due', values);
      onDue(target);
      return;
    }
    targets.transition(target.id, 'publishing');
    const task = run(target, account)
      .catch((err: unknown) => logError(`Could not save a result: ${String(err)}`))
      .finally(() => running.delete(task));
    running.add(task);
  };

  const accountOf = ({ accountId }: Target): Account => accounts.get(accountId ?? '');

  const tick = (): void => {
    if (isPaused()) return;
    const time = now().getTime();
    let changed = false;
    for (const target of targets.listByStatus('scheduled')) {
      const late = time - Date.parse(target.scheduledAt ?? '');
      if (!(late >= 0)) continue;
      try {
        const account = accountOf(target);
        if (late > LATE_MS) targets.transition(target.id, 'overdue');
        // Waits until the page is connected again.
        else if (account.status === 'token_expired') continue;
        else dispatch(target, account);
        changed = true;
      } catch (err) {
        logError(`Could not start a post for ${target.accountName}: ${String(err)}`);
      }
    }
    for (const target of targets.listByStatus('due')) {
      if (time - Date.parse(target.scheduledAt ?? '') >= DUE_MS) {
        targets.transition(target.id, 'overdue', { snoozed_until: null });
        changed = true;
      } else if (target.snoozedUntil !== null && Date.parse(target.snoozedUntil) <= time) {
        targets.snooze(target.id, null);
        onDue(target);
        changed = true;
      }
    }
    if (changed) onChanged();
  };

  return {
    start() {
      targets.cancelAllAssisted();
      // The app ended while these were on their way.
      for (const { id } of targets.listByStatus('publishing')) {
        targets.recordResult(id, unknownResult);
      }
      tick();
      timer = setInterval(tick, TICK_MS);
    },
    stop: () => clearInterval(timer),
    tick,
    postNow(targetId) {
      const target = targets.get(targetId);
      if (target.status === 'overdue') dispatch(target, accountOf(target));
      onChanged();
    },
    skip(targetId) {
      targets.transition(targetId, 'skipped');
      onChanged();
    },
    snooze(targetId, minutes) {
      targets.snooze(targetId, new Date(now().getTime() + minutes * 60_000));
      onChanged();
    },
    async idle() {
      await Promise.all(running);
    },
  };
}
