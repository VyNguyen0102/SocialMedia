import { useTranslation } from 'react-i18next';
import { mediaUrl, posterUrl, type MediaItem } from '../../../shared/media/types';
import { formatDuration } from '../../../shared/media/video-rules';
import { formatSize } from './useMedia';

interface MediaDetailsProps {
  item: MediaItem;
  parent: MediaItem | undefined;
  onOpen: (id: string) => void;
  onDelete: () => void;
  onCrop: () => void;
}

export function MediaDetails({
  item,
  parent,
  onOpen,
  onDelete,
  onCrop,
}: MediaDetailsProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const rows = [
    [t('media.dimensions'), `${item.width}×${item.height}`],
    ...(item.duration === null
      ? []
      : [
          [t('media.duration'), formatDuration(item.duration)],
          [t('media.codec'), [item.videoCodec, item.audioCodec].filter(Boolean).join(', ')],
        ]),
    [t('media.size'), formatSize(item.size, i18n.language)],
    [t('media.type'), item.mime],
    [t('media.sourceLabel'), t(`media.source.${item.source}`)],
    [t('media.added'), new Date(item.createdAt).toLocaleString(i18n.language)],
    ...(item.prompt === null ? [] : [[t('media.prompt'), item.prompt]]),
  ];
  return (
    <aside className="media-details" aria-label={t('media.details')}>
      {item.kind === 'video' ? (
        <video
          src={mediaUrl(item)}
          poster={posterUrl(item.sha256)}
          controls
          preload="metadata"
          aria-label={item.originalName}
        />
      ) : (
        <img src={mediaUrl(item)} alt={item.originalName} />
      )}
      <h2>{item.originalName}</h2>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="muted">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {parent && (
          <div>
            <dt className="muted">{t('media.parent')}</dt>
            <dd>
              <button className="link" onClick={() => onOpen(parent.id)}>
                {parent.originalName}
              </button>
            </dd>
          </div>
        )}
      </dl>
      <div className="actions">
        {item.kind === 'image' && (
          <button className="button" onClick={onCrop}>
            {t('crop.open')}
          </button>
        )}
        <button className="button danger" onClick={onDelete}>
          {t('common.delete')}
        </button>
      </div>
    </aside>
  );
}
