import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeleteMediaResult, MediaItem } from '../../../shared/media/types';
import type { PostStatus } from '../../../shared/posts/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

interface DeleteMediaDialogProps {
  item: MediaItem;
  onClose: () => void;
}

export function DeleteMediaDialog({ item, onClose }: DeleteMediaDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [result, setResult] = useState<DeleteMediaResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      const next = await call('media:delete', {
        id: item.id,
        confirmed: result?.status === 'needs_confirm',
      });
      if (next.status === 'deleted') return onClose();
      setResult(next);
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };

  return (
    <Dialog title={t('media.deleteTitle')} onClose={onClose}>
      {result?.status === 'blocked' ? (
        <>
          <p>{t('media.deleteBlocked')}</p>
          <ul>
            {result.usages.map(({ postTitle, accountName, status }, index) => (
              <li key={index}>
                {postTitle || t('posts.untitled')} – {accountName} (
                {t(`posts.status.${status as PostStatus}`)})
              </li>
            ))}
          </ul>
        </>
      ) : result?.status === 'needs_confirm' ? (
        <>
          {result.drafts.length > 0 && (
            <>
              <p>{t('media.deleteDrafts')}</p>
              <ul>
                {result.drafts.map((title, index) => (
                  <li key={index}>{title || t('posts.untitled')}</li>
                ))}
              </ul>
            </>
          )}
          {result.samples.length > 0 && (
            <>
              <p>{t('media.deleteSamples')}</p>
              <ul>
                {result.samples.map((text, index) => (
                  <li key={index} className="post-text">
                    {text}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <p>{t('media.deleteConfirm', { name: item.originalName })}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>
          {result?.status === 'blocked' ? t('common.close') : t('common.cancel')}
        </button>
        {result?.status !== 'blocked' && (
          <button className="button danger" disabled={busy} onClick={() => void confirm()}>
            {result ? t('media.deleteAnyway') : t('common.delete')}
          </button>
        )}
      </div>
    </Dialog>
  );
}
