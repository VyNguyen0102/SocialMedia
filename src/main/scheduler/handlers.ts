import { titleText } from '../../shared/posts/rules';
import type { ChangeResult, WaitingTarget } from '../../shared/scheduler/types';
import type { AccountsRepository } from '../accounts/repository';
import type { IpcHandlers } from '../ipc/register';
import { CodedError, toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { PostsService } from '../posts/service';
import type { SettingsRepository } from '../settings/repository';
import type { Scheduler } from './runtime';
import type { StatusView } from './status-view';
import type { TargetsRepository } from './targets';

export interface SchedulerHandlerDeps {
  targets: TargetsRepository;
  accounts: Pick<AccountsRepository, 'get' | 'getQueueRules' | 'setQueueRules'>;
  posts: Pick<PostsService, 'get'>;
  scheduler: Scheduler;
  settings: SettingsRepository;
  view: StatusView;
  openExternal: (url: string) => Promise<void>;
  onChanged: () => void;
}

export function createSchedulerHandlers({
  targets,
  accounts,
  posts,
  scheduler,
  settings,
  view,
  openExternal,
  onChanged,
}: SchedulerHandlerDeps): IpcHandlers {
  const waiting = (status: 'due' | 'overdue'): WaitingTarget[] =>
    targets
      .listByStatus(status)
      .map(({ id, postId, accountId, accountName, scheduledAt, snoozedUntil }) => ({
        ...{ id, postId, accountName, status, snoozedUntil, scheduledAt: scheduledAt ?? '' },
        byHand: accounts.get(accountId ?? '').authMode === 'browser',
        title: titleText(posts.get(postId)),
      }));
  const changing = <T>(operation: () => T): T => {
    const result = operation();
    onChanged();
    return result;
  };
  /** Plans targets, and starts at once those whose time is now. */
  const planning = (operation: () => ChangeResult): ChangeResult =>
    changing(() => {
      const result = operation();
      scheduler.tick();
      return result;
    });
  const parseTime = (at: string): Date => {
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) throw new CodedError('INVALID_TIME', 'Not a time');
    return time;
  };

  return {
    'targets:list': (_event, { filter, offset }) => toIpcResult(() => view.list(filter, offset)),
    'targets:between': (_event, { from, to }) => toIpcResult(() => view.between(from, to)),
    'targets:log': (_event, { id }) => toIpcResult(() => view.log(id)),
    'targets:retry': (_event, { id, confirmed }) =>
      toIpcResult(() => planning(() => view.retry(id, confirmed))),
    'targets:reschedule': (_event, { ids, at }) =>
      toIpcResult(() => planning(() => targets.reschedule(ids, parseTime(at)))),
    'targets:deleteDrafts': (_event, { ids }) =>
      toIpcResult(() => changing(() => view.deleteDrafts(ids))),
    'targets:openPost': (_event, { id }) =>
      toIpcResultAsync(async () => openExternal(view.permalink(id))),
    'targets:openPage': (_event, { id }) =>
      toIpcResultAsync(async () => openExternal(view.pageUrl(id))),
    'scheduler:get': () =>
      toIpcResult(() => ({
        paused: settings.get('scheduler.paused'),
        due: waiting('due'),
        overdue: waiting('overdue'),
      })),
    'scheduler:setPaused': (_event, { paused }) =>
      toIpcResult(() => void settings.set('scheduler.paused', paused)),
    'scheduler:postNow': (_event, { id }) => toIpcResult(() => scheduler.postNow(id)),
    'scheduler:snooze': (_event, { id, minutes }) =>
      toIpcResult(() => scheduler.snooze(id, minutes)),
    'scheduler:skip': (_event, { id }) => toIpcResult(() => scheduler.skip(id)),
    'targets:schedule': (_event, { ids, at, atomic = false }) =>
      toIpcResult(() => planning(() => targets.schedule(ids, parseTime(at), { atomic }))),
    'targets:addToQueue': (_event, { ids }) =>
      toIpcResult(() => changing(() => targets.addToQueue(ids))),
    'targets:unschedule': (_event, { ids }) =>
      toIpcResult(() => changing(() => targets.unschedule(ids))),
    'accounts:getQueueRules': (_event, { id }) => toIpcResult(() => accounts.getQueueRules(id)),
    'accounts:setQueueRules': (_event, { id, rules }) =>
      toIpcResult(() => accounts.setQueueRules(id, rules)),
  };
}
