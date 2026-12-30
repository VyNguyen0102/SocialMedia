import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { matchesMedia } from '../../../shared/media/names';
import type { MediaItem } from '../../../shared/media/types';
import { Dialog } from '../components/Dialog';
import { MediaGrid } from '../media/MediaGrid';
import { UploadButton, UploadSummary, useMediaUpload } from '../media/MediaUpload';

interface MediaPickerDialogProps {
  library: MediaItem[];
  /** Gets the items in the order they were clicked. */
  onPick: (items: MediaItem[]) => void;
  onClose: () => void;
}

export function MediaPickerDialog({
  library,
  onPick,
  onClose,
}: MediaPickerDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const upload = useMediaUpload();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);

  const onFiles = async (files: FileList): Promise<void> => {
    const results = await upload.upload(files);
    const ids = results.flatMap((result) => (result.status === 'rejected' ? [] : result.item.id));
    setPicked((before) => [...new Set([...before, ...ids])]);
  };
  const items = picked.flatMap((id) => library.find((item) => item.id === id) ?? []);

  return (
    <Dialog title={t('posts.addMedia')} onClose={onClose}>
      <div className="toolbar">
        <input
          type="search"
          aria-label={t('media.search')}
          placeholder={t('media.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <UploadButton busy={upload.busy} onFiles={(files) => void onFiles(files)} />
      </div>
      <UploadSummary upload={upload} />
      {library.length === 0 && <p className="muted">{t('media.emptyTitle')}</p>}
      <div className="picker-list">
        <MediaGrid
          items={library.filter((item) =>
            matchesMedia(item, { query, kind: 'all', source: 'all' }),
          )}
          selected={picked}
          onClick={({ id }) =>
            setPicked(
              picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id],
            )
          }
        />
      </div>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={items.length === 0}
          onClick={() => onPick(items)}
        >
          {t('posts.addSelected', { count: items.length })}
        </button>
      </div>
    </Dialog>
  );
}
