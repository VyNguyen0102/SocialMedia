import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  PLATFORM_NAMES,
  type AccountRow,
  type CheckReason,
  type Tag,
} from '../../../shared/accounts/types';
import { Icon } from '../components/Icon';
import { Menu } from '../components/Menu';
import { call } from '../ipc';
import { Avatar } from './Avatar';
import { cleanNote } from './note';
import { TagChecklist } from './TagChecklist';

interface AccountItemProps {
  account: AccountRow;
  tags: Tag[];
  onDelete: () => void;
  onReconnect: () => void;
  onQueueRules: () => void;
  onNetwork: () => void;
  onNote: () => void;
}

export function AccountItem({
  account,
  tags,
  onDelete,
  onReconnect,
  onQueueRules,
  onNetwork,
  onNote,
}: AccountItemProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const open = async (): Promise<void> => {
    await call('browser:open', { id: account.id });
    await navigate('/accounts/browser');
  };
  const setTag = (tagId: string, assigned: boolean): void =>
    void call('accounts:setTag', { accountId: account.id, tagId, assigned });

  return (
    <li className="account with-note">
      <div className="account-row">
        <Avatar account={account} />
        <div className="account-main">
          <div className="account-name">{account.name}</div>
          <div className="account-type muted">
            {account.platform === 'facebook' && <Icon name="facebook" />}
            {PLATFORM_NAMES[account.platform]} · {t(`accounts.type.${account.type}`)}
          </div>
          {account.sameUserAs !== null && (
            <div className="warning-text">
              {t('accounts.sameUser', { name: account.sameUserAs })}
            </div>
          )}
          {account.lastCheckFailedAt !== null ? (
            <div className="warning-text" title={account.lastCheckError ?? undefined}>
              {t('accounts.checkFailed', {
                time: new Date(account.lastCheckFailedAt).toLocaleString(i18n.language),
              })}
            </div>
          ) : (
            account.lastCheckError !== null && (
              <div className="warning-text">
                {t(`accounts.reason.${account.lastCheckError as CheckReason}`)}
              </div>
            )
          )}
        </div>
        <div className="chips">
          {tags
            .filter((tag) => account.tagIds.includes(tag.id))
            .map((tag) => (
              <span key={tag.id} className="chip" style={{ backgroundColor: tag.color }}>
                {tag.name}
                <button
                  aria-label={t('tags.remove', { name: tag.name })}
                  onClick={() => setTag(tag.id, false)}
                >
                  ×
                </button>
              </span>
            ))}
        </div>
        <span className="badge" data-status={account.status}>
          {t(`accounts.status.${account.status}`)}
        </span>
        <div className="actions">
          {account.status === 'token_expired' && (
            <button className="button primary" onClick={onReconnect}>
              {t('accounts.reconnect')}
            </button>
          )}
          {account.status === 'logged_out' && (
            <button
              className="button primary"
              onClick={() => void call('accounts:openLogin', { id: account.id })}
            >
              {t('accounts.logIn')}
            </button>
          )}
          {account.authMode === 'browser' && (
            <button
              className={account.status === 'checkpoint' ? 'button primary' : 'button'}
              onClick={() => void open()}
            >
              {t('accounts.open')}
            </button>
          )}
          {account.status === 'checkpoint' && (
            <button
              className="button"
              onClick={() => void call('accounts:markResolved', { id: account.id })}
            >
              {t('accounts.markResolved')}
            </button>
          )}
          <Menu label={t('tags.tags')}>
            <TagChecklist tags={tags} selected={account.tagIds} onToggle={setTag} />
          </Menu>
          <button className="button" onClick={onQueueRules}>
            {t('queue.button')}
          </button>
          {account.authMode === 'browser' && (
            <button className="button" onClick={onNetwork}>
              {t('network.button')}
            </button>
          )}
          <button className="button" onClick={onDelete}>
            {t('common.delete')}
          </button>
        </div>
      </div>
      <div className="account-note">
        {account.note === '' ? (
          <span className="muted">{t('note.empty')}</span>
        ) : (
          <div
            className="note-text"
            dangerouslySetInnerHTML={{ __html: cleanNote(account.note) }}
          />
        )}
        <button className="link" onClick={onNote}>
          {t(account.note === '' ? 'note.add' : 'note.edit')}
        </button>
      </div>
    </li>
  );
}
