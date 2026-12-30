import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { matchesMedia, type MediaFilter } from '../../../shared/media/names';
import type { ImportResult, MediaItem } from '../../../shared/media/types';
import { AiButton } from '../ai/AiButton';
import { GenerateImagesDialog } from '../ai/GenerateImagesDialog';
import { GenerateVideoDialog } from '../ai/GenerateVideoDialog';
import { CropDialog } from './CropDialog';
import { DeleteMediaDialog } from './DeleteMediaDialog';
import { MediaDetails } from './MediaDetails';
import { MediaGrid } from './MediaGrid';
import { DropArea, UploadButton, UploadSummary, useMediaUpload } from './MediaUpload';
import { useMedia } from './useMedia';

const NO_FILTER: MediaFilter = { query: '', kind: 'all', source: 'all' };

function duplicateIds(results: ImportResult[] | null): string[] {
  return (results ?? []).flatMap((r) => (r.status === 'duplicate' ? [r.item.id] : []));
}

export function MediaPage(): React.JSX.Element {
  const { t } = useTranslation();
  const items = useMedia();
  const upload = useMediaUpload();
  const [filter, setFilter] = useState(NO_FILTER);
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MediaItem | null>(null);
  const [dialog, setDialog] = useState<'image' | 'video' | 'crop' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!items) return <h1>{t('nav.media')}</h1>;

  const onFiles = async (files: FileList): Promise<void> => {
    const results = await upload.upload(files);
    // A duplicate could be hidden by the filter.
    if (duplicateIds(results).length > 0) setFilter(NO_FILTER);
  };
  const visible = items.filter((item) => matchesMedia(item, filter));
  const open = items.find((item) => item.id === openId);
  const uploadButton = <UploadButton busy={upload.busy} onFiles={(files) => void onFiles(files)} />;

  return (
    <DropArea onFiles={(files) => void onFiles(files)}>
      <header className="page-header">
        <h1>{t('nav.media')}</h1>
        <div className="actions">
          <AiButton kind="image" onClick={() => setDialog('image')}>
            {t('images.open')}
          </AiButton>
          <AiButton kind="video" onClick={() => setDialog('video')}>
            {t('videos.open')}
          </AiButton>
          {items.length > 0 && uploadButton}
        </div>
      </header>
      {notice && <p role="status">{notice}</p>}
      <UploadSummary upload={upload} />
      {items.length === 0 ? (
        <div className="empty">
          <h2>{t('media.emptyTitle')}</h2>
          <p className="muted">{t('media.emptyText')}</p>
          {uploadButton}
        </div>
      ) : (
        <>
          <div className="toolbar">
            <input
              type="search"
              aria-label={t('media.search')}
              placeholder={t('media.search')}
              value={filter.query}
              onChange={(event) => setFilter({ ...filter, query: event.target.value })}
            />
            <select
              aria-label={t('media.kindLabel')}
              value={filter.kind}
              onChange={(event) =>
                setFilter({ ...filter, kind: event.target.value as MediaFilter['kind'] })
              }
            >
              {(['all', 'image', 'video'] as const).map((kind) => (
                <option key={kind} value={kind}>
                  {t(`media.kind.${kind}`)}
                </option>
              ))}
            </select>
            <select
              aria-label={t('media.sourceLabel')}
              value={filter.source}
              onChange={(event) =>
                setFilter({ ...filter, source: event.target.value as MediaFilter['source'] })
              }
            >
              {(['all', 'upload', 'generated', 'edited'] as const).map((source) => (
                <option key={source} value={source}>
                  {t(`media.source.${source}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="media-layout">
            {visible.length > 0 ? (
              <MediaGrid
                items={visible}
                selected={open ? [open.id] : []}
                highlighted={duplicateIds(upload.results)}
                onClick={(item) => setOpenId(item.id === openId ? null : item.id)}
              />
            ) : (
              <p className="muted">{t('media.noMatch')}</p>
            )}
            {open && (
              <MediaDetails
                item={open}
                parent={items.find((item) => item.id === open.parentId)}
                onOpen={setOpenId}
                onDelete={() => setDeleting(open)}
                onCrop={() => setDialog('crop')}
              />
            )}
          </div>
        </>
      )}
      {dialog === 'image' && (
        <GenerateImagesDialog
          postText=""
          saveLabel={t('images.save')}
          onSaved={() => setDialog(null)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'video' && (
        <GenerateVideoDialog
          postText=""
          target={null}
          onStarted={() => {
            setNotice(t('videos.started'));
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'crop' && open && (
        <CropDialog
          item={open}
          onSaved={(item, reused) => {
            setNotice(reused ? t('crop.reused') : null);
            setFilter(NO_FILTER);
            setOpenId(item.id);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {deleting && <DeleteMediaDialog item={deleting} onClose={() => setDeleting(null)} />}
    </DropArea>
  );
}
