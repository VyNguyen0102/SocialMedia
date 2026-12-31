import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountRow } from '../../../shared/accounts/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { NoteEditor } from './NoteEditor';

export function NoteDialog({
  account,
  onClose,
}: {
  account: AccountRow;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [note, setNote] = useState(account.note);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    try {
      await call('accounts:setNote', { id: account.id, note });
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  const title = t('note.title', { name: account.name });
  return (
    <Dialog title={title} onClose={onClose}>
      <NoteEditor note={account.note} label={title} onChange={setNote} />
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button type="button" className="button primary" onClick={() => void save()}>
          {t('common.save')}
        </button>
      </div>
    </Dialog>
  );
}
