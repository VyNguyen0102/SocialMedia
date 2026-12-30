import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PLATFORM_NAMES, type AccountRow, type AccountsData } from '../../../shared/accounts/types';
import {
  addTag,
  removeTag,
  selectedAccounts,
  setAccount,
  type TargetSelection,
} from '../../../shared/posts/selection';
import type { PostTarget } from '../../../shared/posts/types';
import type { VideoViolation } from '../../../shared/media/video-rules';
import { AssistedButton } from '../assisted/AssistedButton';
import { formatTime, violationText } from '../scheduler/format';

interface TargetsFieldProps {
  accounts: AccountsData;
  /** The saved targets. */
  targets: PostTarget[];
  selection: TargetSelection;
  lock: 'publishing' | 'posted' | null;
  onChange: (selection: TargetSelection) => void;
  onUnschedule: (targetId: string) => void;
  /** Problems of the post's videos on an account. */
  checkVideo: (account: AccountRow) => VideoViolation[];
  onError: (message: string | null) => void;
}

export function TargetsField({
  accounts: { accounts, tags },
  targets,
  selection,
  lock,
  onChange,
  onUnschedule,
  checkVideo,
  onError,
}: TargetsFieldProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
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
            <div key={account.id} className="target-row">
              <label className="check">
                <input
                  type="checkbox"
                  checked={selected.includes(account.id)}
                  disabled={isFixed(account.id)}
                  onChange={(event) =>
                    onChange(setAccount(selection, account.id, event.target.checked))
                  }
                />
                {account.name}
                <span className="muted">
                  {account.platform === 'facebook'
                    ? t(`accounts.type.${account.type}`)
                    : PLATFORM_NAMES[account.platform]}
                </span>
                {target && target.status !== 'draft' && (
                  <span className="badge" data-status={target.status}>
                    {t(`posts.status.${target.status}`)}
                  </span>
                )}
              </label>
              {target?.status === 'scheduled' && target.scheduledAt !== null && (
                <>
                  <span className="muted">{formatTime(target.scheduledAt, i18n.language)}</span>
                  <button type="button" className="link" onClick={() => onUnschedule(target.id)}>
                    {t('schedule.unschedule')}
                  </button>
                </>
              )}
              {selected.includes(account.id) &&
                target?.status !== 'posted' &&
                checkVideo(account).map((violation) => (
                  <span
                    key={violation.code}
                    className={violation.severity === 'error' ? 'error-text' : 'warning-text'}
                  >
                    {violationText(t, violation)}
                  </span>
                ))}
              {target && account.authMode === 'browser' && (
                <AssistedButton target={target} className="link" onError={onError} />
              )}
              {target?.status === 'failed' && target.lastError !== null && (
                <span className="warning-text">{target.lastError}</span>
              )}
            </div>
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
