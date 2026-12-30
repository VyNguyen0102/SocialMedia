import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountsData } from '../../../shared/accounts/types';
import {
  addTag,
  removeTag,
  selectedAccounts,
  setAccount,
  type TargetSelection,
} from '../../../shared/posts/selection';
import type { PostTarget } from '../../../shared/posts/types';

interface TargetsFieldProps {
  accounts: AccountsData;
  /** The saved targets. */
  targets: PostTarget[];
  selection: TargetSelection;
  lock: 'publishing' | 'posted' | null;
  onChange: (selection: TargetSelection) => void;
}

export function TargetsField({
  accounts: { accounts, tags },
  targets,
  selection,
  lock,
  onChange,
}: TargetsFieldProps): React.JSX.Element {
  const { t } = useTranslation();
  const [emptyTag, setEmptyTag] = useState(false);
  const selected = selectedAccounts(selection);
  const deleted = targets.filter((target) => target.accountId === null);

  const toggleTag = (tagId: string, picked: boolean): void => {
    if (!picked) return onChange(removeTag(selection, tagId));
    const ids = accounts.filter((account) => account.tagIds.includes(tagId)).map(({ id }) => id);
    setEmptyTag(ids.length === 0);
    if (ids.length > 0) onChange(addTag(selection, tagId, ids));
  };
  /** Published targets stay, and a published post gets no new ones. */
  const isFixed = (accountId: string): boolean => {
    const status = targets.find((target) => target.accountId === accountId)?.status;
    if (lock === 'publishing') return true;
    return lock === 'posted' && (status === undefined || status === 'posted');
  };

  return (
    <fieldset className="targets">
      <legend>{t('posts.targets', { count: selected.length + deleted.length })}</legend>
      {lock === null && tags.length > 0 && (
        <div className="tag-picker" role="group" aria-label={t('tags.tags')}>
          {tags.map((tag) => {
            const picked = tag.id in selection.tags;
            return (
              <button
                key={tag.id}
                type="button"
                className="tag-button"
                aria-pressed={picked}
                onClick={() => toggleTag(tag.id, !picked)}
              >
                <span className="dot" style={{ backgroundColor: tag.color }} />
                {tag.name}
              </button>
            );
          })}
        </div>
      )}
      {emptyTag && <p className="warning-text">{t('posts.emptyTag')}</p>}
      {accounts.length === 0 && <p className="muted">{t('accounts.emptyTitle')}</p>}
      <div className="target-list">
        {accounts.map((account) => {
          const target = targets.find(({ accountId }) => accountId === account.id);
          return (
            <label key={account.id} className="check">
              <input
                type="checkbox"
                checked={selected.includes(account.id)}
                disabled={isFixed(account.id)}
                onChange={(event) =>
                  onChange(setAccount(selection, account.id, event.target.checked))
                }
              />
              {account.name}
              <span className="muted">{t(`accounts.type.${account.type}`)}</span>
              {target && target.status !== 'draft' && (
                <span className="badge" data-status={target.status}>
                  {t(`posts.status.${target.status}`)}
                </span>
              )}
            </label>
          );
        })}
        {deleted.map((target) => (
          <div key={target.id} className="check">
            {target.accountName}
            <span className="muted">{t('posts.deletedAccount')}</span>
            <span className="badge" data-status={target.status}>
              {t(`posts.status.${target.status}`)}
            </span>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
