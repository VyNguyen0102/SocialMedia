import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountRow } from '../../../shared/accounts/types';
import { NoteEditor } from '../accounts/NoteEditor';
import { call, errorText } from '../ipc';

const SAVE_AFTER_MS = 500;

/**
 * The account's note over its web page. It saves by itself, because the user can switch to
 * another tab at any time.
 */
export function NotePanel({
  account,
  onClose,
}: {
  account: AccountRow;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { id } = account;
  const [error, setError] = useState<string | null>(null);
  /** Text that is not saved yet. */
  const unsaved = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const save = async (): Promise<void> => {
    const note = unsaved.current;
    if (note === null) return;
    unsaved.current = null;
    try {
      await call('accounts:setNote', { id, note });
      setError(null);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (unsaved.current === null) return;
      // Nothing is left on screen that could show an error.
      call('accounts:setNote', { id, note: unsaved.current }).catch(() => undefined);
    },
    [id],
  );

  const title = t('note.title', { name: account.name });
  return (
    <aside
      className="note-panel"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <header>
        <strong>{title}</strong>
        <button className="button" onClick={onClose}>
          {t('common.close')}
        </button>
      </header>
      <NoteEditor
        note={account.note}
        label={title}
        onChange={(note) => {
          unsaved.current = note;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
        }}
      />
      {error ? <p role="alert">{error}</p> : <p className="muted">{t('note.autosave')}</p>}
    </aside>
  );
}
