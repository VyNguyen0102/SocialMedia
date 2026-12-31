import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { matchesFilter } from '../../../shared/accounts/search';
import { needsAttention, type AccountRow, type Platform } from '../../../shared/accounts/types';
import { call } from '../ipc';
import { Menu } from '../components/Menu';
import { AccountItem } from './AccountItem';
import { AccountsTabs } from './AccountsTabs';
import { AddPersonalDialog } from './AddPersonalDialog';
import { ConnectDialog } from './ConnectDialog';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { NetworkDialog } from './NetworkDialog';
import { NoteDialog } from './NoteDialog';
import { QueueRulesDialog } from './QueueRulesDialog';
import { TagChecklist } from './TagChecklist';
import { TagManagerDialog } from './TagManagerDialog';
import { useAccounts } from './useAccounts';

type OpenDialog =
  | { connect: Platform }
  | { personal: Platform }
  | 'tags'
  | { delete: AccountRow }
  | { reconnect: AccountRow }
  | { queue: AccountRow }
  | { note: AccountRow }
  | null;

export function AccountsPage(): React.JSX.Element {
  const { t } = useTranslation();
  const data = useAccounts();
  const [query, setQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  // The browser links to an account's network settings.
  const [params, setParams] = useSearchParams();
  const networkOf = data?.accounts.find(({ id }) => id === params.get('network'));
  const closeDialog = (): void => setDialog(null);

  if (!data) return <h1>{t('nav.accounts')}</h1>;

  // A selected tag may have been deleted since.
  const filterTags = selectedTags.filter((id) => data.tags.some((tag) => tag.id === id));
  const attention = data.accounts.filter(needsAttention);
  // Once every problem is solved the whole list comes back.
  const onlyAttention = attentionOnly && attention.length > 0;
  const visible = (onlyAttention ? attention : data.accounts).filter((account) =>
    matchesFilter(account, query, filterTags),
  );
  const isEmpty = data.accounts.length === 0;

  const addButtons = (
    <div className="actions">
      <button className="button primary" onClick={() => setDialog({ connect: 'facebook' })}>
        {t('accounts.addFanpage')}
      </button>
      <button className="button" onClick={() => setDialog({ personal: 'facebook' })}>
        {t('accounts.addPersonal')}
      </button>
      <button className="button" onClick={() => setDialog({ personal: 'instagram' })}>
        {t('instagram.add')}
      </button>
      <button className="button" onClick={() => setDialog({ personal: 'threads' })}>
        {t('threads.add')}
      </button>
    </div>
  );

  return (
    <>
      <AccountsTabs />
      <header className="page-header">
        <h1>{t('nav.accounts')}</h1>
        {!isEmpty && addButtons}
      </header>

      {isEmpty ? (
        <div className="empty">
          <h2>{t('accounts.emptyTitle')}</h2>
          <p className="muted">{t('accounts.emptyText')}</p>
          {addButtons}
        </div>
      ) : (
        <>
          <div className="toolbar">
            <input
              type="search"
              aria-label={t('accounts.search')}
              placeholder={t('accounts.search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Menu
              label={
                t('tags.filter') + (filterTags.length > 0 ? ` (${String(filterTags.length)})` : '')
              }
            >
              <TagChecklist
                tags={data.tags}
                selected={filterTags}
                onToggle={(id, checked) =>
                  setSelectedTags(
                    checked ? [...filterTags, id] : filterTags.filter((tag) => tag !== id),
                  )
                }
              />
            </Menu>
            <button className="button" onClick={() => setDialog('tags')}>
              {t('tags.manage')}
            </button>
            <button
              className="button"
              disabled={data.checking}
              onClick={() => void call('accounts:checkNow')}
            >
              {data.checking ? t('accounts.checking') : t('accounts.checkNow')}
            </button>
          </div>

          {attention.length > 0 && (
            <div className="attention">
              <button className="link" onClick={() => setAttentionOnly(true)}>
                {t('accounts.attention', { count: attention.length })}
              </button>
              {onlyAttention && (
                <button className="link" onClick={() => setAttentionOnly(false)}>
                  {t('accounts.showAll')}
                </button>
              )}
            </div>
          )}

          {visible.length > 0 ? (
            <ul className="account-list">
              {visible.map((account) => (
                <AccountItem
                  key={account.id}
                  account={account}
                  tags={data.tags}
                  onDelete={() => setDialog({ delete: account })}
                  onReconnect={() => setDialog({ reconnect: account })}
                  onQueueRules={() => setDialog({ queue: account })}
                  onNote={() => setDialog({ note: account })}
                  onNetwork={() => setParams({ network: account.id })}
                />
              ))}
            </ul>
          ) : (
            <div className="empty">
              <p>{t('accounts.noMatch')}</p>
              <button
                className="button"
                onClick={() => {
                  setQuery('');
                  setSelectedTags([]);
                  setAttentionOnly(false);
                }}
              >
                {t('accounts.clearFilters')}
              </button>
            </div>
          )}
        </>
      )}

      {networkOf && (
        <NetworkDialog
          key={networkOf.id}
          account={networkOf}
          onClose={() => setParams({}, { replace: true })}
        />
      )}
      {dialog !== null && typeof dialog === 'object' && 'connect' in dialog && (
        <ConnectDialog platform={dialog.connect} onClose={closeDialog} />
      )}
      {dialog !== null && typeof dialog === 'object' && 'personal' in dialog && (
        <AddPersonalDialog
          platform={dialog.personal}
          {...(dialog.personal !== 'facebook' && {
            onUseApi: () => setDialog({ connect: dialog.personal }),
          })}
          onClose={closeDialog}
        />
      )}
      {dialog === 'tags' && <TagManagerDialog data={data} onClose={closeDialog} />}
      {dialog !== null && typeof dialog === 'object' && 'reconnect' in dialog && (
        <ConnectDialog
          platform={dialog.reconnect.platform}
          account={dialog.reconnect}
          onClose={closeDialog}
        />
      )}
      {dialog !== null && typeof dialog === 'object' && 'queue' in dialog && (
        <QueueRulesDialog account={dialog.queue} onClose={closeDialog} />
      )}
      {dialog !== null && typeof dialog === 'object' && 'note' in dialog && (
        <NoteDialog account={dialog.note} onClose={closeDialog} />
      )}
      {dialog !== null && typeof dialog === 'object' && 'delete' in dialog && (
        <DeleteAccountDialog account={dialog.delete} onClose={closeDialog} />
      )}
    </>
  );
}
