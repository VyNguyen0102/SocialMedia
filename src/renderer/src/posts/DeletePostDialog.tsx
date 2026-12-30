import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeletePostResult } from '../../../shared/posts/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { useStatusText } from './useStatusText';

interface DeletePostDialogProps {
  postId: string;
  onDeleted: () => void;
  onClose: () => void;
}

export function DeletePostDialog({
  postId,
  onDeleted,
  onClose,
}: DeletePostDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const listStatuses = useStatusText();
  const [result, setResult] = useState<DeletePostResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const confirm = async (): Promise<void> => {
    try {
      const confirmed = result?.status === 'needs_confirm';
      const next = await call('posts:delete', { id: postId, confirmed });
      if (next.status === 'deleted') onDeleted();
      else setResult(next);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog title={t('posts.deleteTitle')} onClose={onClose}>
      <p>
        {result?.status === 'publishing'
          ? t('errors.POST_PUBLISHING')
          : result?.status === 'needs_confirm'
            ? t('posts.deleteActive', { statuses: listStatuses(result.counts) })
            : t('posts.deleteConfirm')}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>
          {result?.status === 'publishing' ? t('common.close') : t('common.cancel')}
        </button>
        {result?.status !== 'publishing' && (
          <button className="button danger" onClick={() => void confirm()}>
            {result ? t('posts.deleteAnyway') : t('common.delete')}
          </button>
        )}
      </div>
    </Dialog>
  );
}
