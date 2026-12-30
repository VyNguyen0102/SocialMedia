import { useTranslation } from 'react-i18next';
import type { Tag } from '../../../shared/accounts/types';

interface TagChecklistProps {
  tags: Tag[];
  selected: string[];
  onToggle: (tagId: string, checked: boolean) => void;
}

export function TagChecklist({ tags, selected, onToggle }: TagChecklistProps): React.JSX.Element {
  const { t } = useTranslation();
  if (tags.length === 0) return <p className="muted">{t('tags.none')}</p>;
  return (
    <>
      {tags.map((tag) => (
        <label key={tag.id} className="check">
          <input
            type="checkbox"
            checked={selected.includes(tag.id)}
            onChange={(event) => onToggle(tag.id, event.target.checked)}
          />
          <span className="dot" style={{ backgroundColor: tag.color }} />
          {tag.name}
        </label>
      ))}
    </>
  );
}
