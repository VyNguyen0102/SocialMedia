import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TAG_COLORS, type AccountsData, type Tag } from '../../../shared/accounts/types';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { call, errorText } from '../ipc';

function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="colors" role="radiogroup" aria-label={t('tags.color')}>
      {TAG_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={color === value}
          aria-label={color}
          style={{ backgroundColor: color }}
          onClick={() => onChange(color)}
        />
      ))}
    </div>
  );
}

interface TagFormProps {
  label: string;
  submitLabel: string;
  initial: { name: string; color: string };
  onSubmit: (value: { name: string; color: string }) => Promise<unknown>;
  onCancel?: () => void;
}

function TagForm({
  label,
  submitLabel,
  initial,
  onSubmit,
  onCancel,
}: TagFormProps): React.JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState(initial.color);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    try {
      await onSubmit({ name, color });
      setName(initial.name);
      setColor(initial.color);
      setError(null);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <form
      className="tag-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="actions">
        <input
          aria-label={label}
          placeholder={label}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button className="button primary">{submitLabel}</button>
        {onCancel && (
          <button type="button" className="button" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
      </div>
      <ColorPicker value={color} onChange={setColor} />
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function TagRow({ tag, usedBy }: { tag: Tag; usedBy: number }): React.JSX.Element {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');

  if (mode === 'edit') {
    return (
      <li>
        <TagForm
          label={t('tags.name')}
          submitLabel={t('common.save')}
          initial={tag}
          onSubmit={async (value) => {
            await call('tags:update', { id: tag.id, ...value });
            setMode('view');
          }}
          onCancel={() => setMode('view')}
        />
      </li>
    );
  }
  return (
    <li className="tag-row">
      {mode === 'delete' ? (
        <>
          <span>{t('tags.confirmDelete', { name: tag.name, count: usedBy })}</span>
          <div className="actions">
            <button className="button" onClick={() => setMode('view')}>
              {t('common.cancel')}
            </button>
            <button
              className="button danger"
              onClick={() => void call('tags:delete', { id: tag.id })}
            >
              {t('common.delete')}
            </button>
          </div>
        </>
      ) : (
        <>
          <span className="chip" style={{ backgroundColor: tag.color }}>
            {tag.name}
          </span>
          <div className="actions">
            <button
              className="button"
              aria-label={t('tags.edit', { name: tag.name })}
              onClick={() => setMode('edit')}
            >
              <Icon name="posts" />
            </button>
            <button
              className="button"
              aria-label={t('tags.deleteNamed', { name: tag.name })}
              onClick={() => setMode('delete')}
            >
              ×
            </button>
          </div>
        </>
      )}
    </li>
  );
}

interface TagManagerDialogProps {
  data: AccountsData;
  onClose: () => void;
}

export function TagManagerDialog({ data, onClose }: TagManagerDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Dialog title={t('tags.manage')} onClose={onClose}>
      <TagForm
        label={t('tags.newName')}
        submitLabel={t('tags.create')}
        initial={{ name: '', color: TAG_COLORS[0] }}
        onSubmit={(value) => call('tags:create', value)}
      />
      <ul className="tag-list">
        {data.tags.map((tag) => (
          <TagRow
            key={tag.id}
            tag={tag}
            usedBy={data.accounts.filter((account) => account.tagIds.includes(tag.id)).length}
          />
        ))}
      </ul>
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </Dialog>
  );
}
