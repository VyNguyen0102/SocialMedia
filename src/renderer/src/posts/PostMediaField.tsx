import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { thumbUrl, type MediaItem } from '../../../shared/media/types';
import type { PostMedia } from '../../../shared/posts/types';
import { MediaPickerDialog } from './MediaPickerDialog';

interface PostMediaFieldProps {
  media: PostMedia[];
  library: MediaItem[];
  readOnly: boolean;
  onChange: (media: PostMedia[]) => void;
}

export function PostMediaField({
  media,
  library,
  readOnly,
  onChange,
}: PostMediaFieldProps): React.JSX.Element {
  const { t } = useTranslation();
  const [picking, setPicking] = useState(false);
  const [dragged, setDragged] = useState<number | null>(null);

  const move = (from: number, to: number): void => {
    const next = [...media];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };

  return (
    <div className="field">
      <span className="field-label">{t('nav.media')}</span>
      {media.length > 0 && (
        <ol className="post-media">
          {media.map((item, index) => (
            <li
              key={item.id ?? `deleted-${index}`}
              draggable={!readOnly}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                setDragged(index);
              }}
              onDragEnd={() => setDragged(null)}
              onDragOver={(event) => {
                if (dragged !== null) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged !== null) move(dragged, index);
                setDragged(null);
              }}
            >
              {item.sha256 === null ? (
                <span className="deleted-media" title={item.name}>
                  {t('posts.deletedMedia')}
                </span>
              ) : (
                <img src={thumbUrl(item.sha256)} alt={item.name} draggable={false} />
              )}
              {!readOnly && (
                <span className="actions">
                  <button
                    type="button"
                    className="link"
                    disabled={index === 0}
                    aria-label={t('posts.moveLeft', { name: item.name })}
                    onClick={() => move(index, index - 1)}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className="link"
                    disabled={index === media.length - 1}
                    aria-label={t('posts.moveRight', { name: item.name })}
                    onClick={() => move(index, index + 1)}
                  >
                    →
                  </button>
                  <button
                    type="button"
                    className="link"
                    aria-label={t('tags.remove', { name: item.name })}
                    onClick={() => onChange(media.filter((_, other) => other !== index))}
                  >
                    ×
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {!readOnly && (
        <div>
          <button type="button" className="button" onClick={() => setPicking(true)}>
            {t('posts.addMedia')}
          </button>
        </div>
      )}
      {picking && (
        <MediaPickerDialog
          library={library.filter((item) => media.every(({ id }) => id !== item.id))}
          onPick={(items) => {
            onChange([
              ...media,
              ...items.map(({ id, originalName, sha256 }) => ({ id, name: originalName, sha256 })),
            ]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
