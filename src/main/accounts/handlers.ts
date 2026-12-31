import type { Account, AccountRow } from '../../shared/accounts/types';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { AccountDeletion } from './deletion';
import type { HealthService } from './health';
import type { AccountNetwork } from './network';
import type { PersonalLogin } from './personal-login';
import type { AccountsRepository } from './repository';
import type { TagsRepository } from './tags-repository';

export interface AccountHandlerDeps {
  accounts: AccountsRepository;
  tags: TagsRepository;
  deletion: AccountDeletion;
  personalLogin: PersonalLogin;
  health: HealthService;
  network: AccountNetwork;
  avatarUrl: (account: Account) => string | null;
  /** Tells the renderer to load the list again. */
  onChanged: () => void;
}

export function createAccountHandlers(deps: AccountHandlerDeps): IpcHandlers {
  const { accounts, tags, deletion, personalLogin, health, network, avatarUrl, onChanged } = deps;

  const rows = (): AccountRow[] => {
    const all = accounts.list();
    const links = accounts.tagLinks();
    return all.map((account, index) => {
      const older = all
        .slice(0, index)
        .find(
          (other) =>
            account.authMode === 'browser' &&
            other.authMode === 'browser' &&
            other.platform === account.platform &&
            account.externalId !== null &&
            other.externalId === account.externalId,
        );
      return {
        id: account.id,
        platform: account.platform,
        type: account.type,
        authMode: account.authMode,
        name: account.name,
        avatarUrl: avatarUrl(account),
        status: account.status,
        lastCheckError: account.lastCheckError,
        lastCheckFailedAt: account.lastCheckFailedAt,
        tagIds: links.get(account.id) ?? [],
        sameUserAs: older?.name ?? null,
        note: account.note,
      };
    });
  };

  const changing = <T>(operation: () => T): T => {
    const result = operation();
    onChanged();
    return result;
  };

  return {
    'accounts:list': () =>
      toIpcResult(() => ({
        accounts: rows(),
        tags: tags.list(),
        checking: health.isRunning(),
      })),
    'accounts:checkNow': () => toIpcResult(() => void health.checkNow()),
    'accounts:markResolved': (_event, { id }) =>
      toIpcResult(() =>
        changing(() => {
          if (accounts.get(id).status === 'checkpoint') accounts.setStatus(id, 'ok');
        }),
      ),
    'accounts:addPersonal': (_event, { platform, name }) =>
      toIpcResultAsync(async () => {
        const account = accounts.create({ platform, type: 'personal', name });
        await network.apply(account);
        personalLogin.open(account);
        onChanged();
        return { id: account.id };
      }),
    'accounts:openLogin': (_event, { id }) =>
      toIpcResult(() => personalLogin.open(accounts.get(id))),
    'accounts:setTag': (_event, { accountId, tagId, assigned }) =>
      toIpcResult(() => changing(() => accounts.setTag(accountId, tagId, assigned))),
    'accounts:setNote': (_event, { id, note }) =>
      toIpcResult(() => changing(() => accounts.setNote(id, note))),
    'accounts:getNetwork': (_event, { id }) => toIpcResult(() => network.get(id)),
    'accounts:setNetwork': (_event, { id, settings }) =>
      toIpcResultAsync(() => network.save(id, settings)),
    'accounts:testProxy': (_event, { id, settings }) =>
      toIpcResultAsync(() => network.test(id, settings)),
    'accounts:countBlocking': (_event, { id }) => toIpcResult(() => deletion.countBlocking(id)),
    'accounts:delete': (_event, { id }) =>
      toIpcResultAsync(async () => {
        const result = await deletion.deleteAccount(id);
        onChanged();
        return result;
      }),
    'tags:create': (_event, input) => toIpcResult(() => changing(() => tags.create(input))),
    'tags:update': (_event, tag) => toIpcResult(() => changing(() => tags.update(tag))),
    'tags:delete': (_event, { id }) => toIpcResult(() => changing(() => tags.delete(id))),
  };
}
