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

/** Opens the account's tab with the post filled in. The user clicks Post there. */
export function AssistedButton({
  target,
  withName = false,
  className = 'button',
  onError,
}: AssistedButtonProps): React.JSX.Element {
  const { t } = useTranslation();
  const enabled = canAssist(target.status);
  const start = async (): Promise<void> => {
    onError(null);
    try {
      await call('assisted:start', { id: target.id });
    } catch (err) {
      onError(errorText(t, err));
    }
  };
  return (
    <button
      type="button"
      className={className}
      disabled={!enabled}
      title={enabled ? undefined : t(`posts.status.${target.status}`)}
      onClick={() => void start()}
    >
      {t('assisted.start')}
      {withName && `: ${target.accountName}`}
    </button>
  );
}
