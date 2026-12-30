import { useTranslation } from 'react-i18next';
import { canAssist } from '../../../shared/assisted/types';
import type { PostStatus } from '../../../shared/posts/types';
import { call, errorText } from '../ipc';

interface AssistedButtonProps {
  target: { id: string; status: PostStatus; accountName: string };
  /** Adds the account's name, for lists of several accounts. */
  withName?: boolean;
  className?: string;
  onError: (message: string | null) => void;
}

/**
 * Opens the account's tab with the post filled in. The user clicks Post there.
 * The app cannot see that the user closed the website's composer, so a post that
 * is under way can be continued or cancelled here too.
 */
export function AssistedButton({
  target,
  withName = false,
  className = 'button',
  onError,
}: AssistedButtonProps): React.JSX.Element {
  const { t } = useTranslation();
  const active = target.status === 'publishing';
  const enabled = active || canAssist(target.status);
  const run = async (action: () => Promise<unknown>): Promise<void> => {
    onError(null);
    try {
      await action();
    } catch (err) {
      onError(errorText(t, err));
    }
  };
  const start = (
    <button
      type="button"
      className={className}
      disabled={!enabled}
      title={enabled ? undefined : t(`posts.status.${target.status}`)}
      onClick={() => void run(() => call('assisted:start', { id: target.id }))}
    >
      {t(active ? 'assisted.continue' : 'assisted.start')}
      {withName && `: ${target.accountName}`}
    </button>
  );
  if (!active) return start;
  return (
    <>
      {start}
      <button
        type="button"
        className={className}
        onClick={() =>
          void run(() => call('assisted:finish', { id: target.id, outcome: 'cancelled' }))
        }
      >
        {t('assisted.cancel')}
        {withName && `: ${target.accountName}`}
      </button>
    </>
  );
}
