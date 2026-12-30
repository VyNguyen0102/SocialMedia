import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { thumbUrl, type MediaItem } from '../../../shared/media/types';
import type { PostMedia } from '../../../shared/posts/types';
import { AiButton } from '../ai/AiButton';
import { GenerateImagesDialog } from '../ai/GenerateImagesDialog';
import { GenerateVideoDialog } from '../ai/GenerateVideoDialog';
import { CropDialog } from '../media/CropDialog';
import { MediaPickerDialog } from './MediaPickerDialog';

interface PostMediaFieldProps {
  media: PostMedia[];
  library: MediaItem[];
  readOnly: boolean;
  /** Shown text, for prompts. */
  text: string;
  /** Empty for a post that is not saved yet. */
  postId: string;
  accountId: string | null;
  onChange: (media: PostMedia[]) => void;
}

const toPostMedia = ({ id, originalName, sha256 }: MediaItem): PostMedia => ({
  ...{ id, name: originalName, sha256 },
});

export function PostMediaField({
  media,
  library,
  readOnly,
  text,
  postId,
  accountId,
  onChange,
}: PostMediaFieldProps): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState<'picker' | 'image' | 'video' | null>(null);
  const [cropping, setCropping] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cropped = library.find(({ id }) => cropping !== null && id === media[cropping]?.id);
  const [dragged, setDragged] = useState<number | null>(null);

  const add = (items: MediaItem[]): void => {
    const known = new Set(media.map(({ id }) => id));
    onChange([...media, ...items.filter(({ id }) => !known.has(id)).map(toPostMedia)]);
    setOpen(null);
  };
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
                  {library.some(({ id, kind }) => id === item.id && kind === 'image') && (
                    <button
                      type="button"
                      className="link"
                      aria-label={t('crop.openNamed', { name: item.name })}
                      onClick={() => setCropping(index)}
                    >
                      {t('crop.open')}
                    </button>
                  )}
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
        <div className="actions">
          <button type="button" className="button" onClick={() => setOpen('picker')}>
            {t('posts.addMedia')}
          </button>
          <AiButton kind="image" onClick={() => setOpen('image')}>
            {t('images.open')}
          </AiButton>
          <AiButton kind="video" disabled={postId === ''} onClick={() => setOpen('video')}>
            {t('videos.open')}
          </AiButton>
          {postId === '' && <span className="muted">{t('videos.saveFirst')}</span>}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {open === 'image' && (
        <GenerateImagesDialog
          postText={text}
          saveLabel={t('images.attach')}
          onSaved={add}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'video' && (
        <GenerateVideoDialog
          postText={text}
          target={{ postId, accountId }}
          onStarted={() => {
            setNotice(t('videos.started'));
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {cropped && (
        <CropDialog
          item={cropped}
          onSaved={(item, reused) => {
            setNotice(reused ? t('crop.reused') : null);
            onChange(media.map((old, index) => (index === cropping ? toPostMedia(item) : old)));
            setCropping(null);
          }}
          onClose={() => setCropping(null)}
        />
      )}
      {open === 'picker' && (
        <MediaPickerDialog
          library={library.filter((item) => media.every(({ id }) => id !== item.id))}
          onPick={add}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
