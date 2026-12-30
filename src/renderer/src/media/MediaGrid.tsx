import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { thumbUrl, type MediaItem } from '../../../shared/media/types';
import { formatDuration } from '../../../shared/media/video-rules';
import { formatSize } from './useMedia';

interface MediaGridProps {
  items: MediaItem[];
  selected: string[];
  /** Items to point out; the first one is scrolled into view. */
  highlighted?: string[];
  onClick: (item: MediaItem) => void;
}

export function MediaGrid({
  items,
  selected,
  highlighted = [],
  onClick,
}: MediaGridProps): React.JSX.Element {
  const { i18n } = useTranslation();
  const first = useRef<HTMLLIElement>(null);
  const target = highlighted[0];

  useEffect(() => {
    if (target !== undefined) first.current?.scrollIntoView({ block: 'nearest' });
  }, [target]);

  return (
    <ul className="media-grid">
      {items.map((item) => (
        <li
          key={item.id}
          ref={item.id === target ? first : undefined}
          data-highlighted={highlighted.includes(item.id) || undefined}
        >
          <button aria-pressed={selected.includes(item.id)} onClick={() => onClick(item)}>
            <img src={thumbUrl(item.sha256)} alt="" loading="lazy" />
            <span className="media-name">{item.originalName}</span>
            <span className="muted">
              {item.duration !== null && `${formatDuration(item.duration)} · `}
              {item.width}×{item.height} · {formatSize(item.size, i18n.language)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
