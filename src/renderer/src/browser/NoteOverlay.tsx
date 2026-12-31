import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccounts } from '../accounts/useAccounts';
import { Icon } from '../components/Icon';
import { call } from '../ipc';
import { useLiveData } from '../useLiveData';
import { NotePanel } from './NotePanel';

/** Floats over the web page in a view of its own, which is as small as its content. */
export function NoteOverlay(): React.JSX.Element | null {
  const { t } = useTranslation();
  const info = useLiveData('browser:get', 'browser:changed');
  const accounts = useAccounts()?.accounts;
  const [open, setOpen] = useState(false);
  const account = accounts?.find(({ id }) => id === info?.active);

  useEffect(() => {
    document.documentElement.dataset['overlay'] = '';
  }, []);

  const show = async (): Promise<void> => {
    // First the room, then the content.
    await call('browser:setNoteOpen', { open: true });
    setOpen(true);
  };
  const hide = (): void => {
    setOpen(false);
    void call('browser:setNoteOpen', { open: false });
  };

  if (!account) return null;
  if (open) return <NotePanel key={account.id} account={account} onClose={hide} />;
  const label = t(account.note === '' ? 'note.add' : 'note.edit');
  return (
    <button
      className="note-button"
      aria-label={label}
      title={label}
      data-filled={account.note !== '' || undefined}
      onClick={() => void show()}
    >
      <Icon name="note" />
    </button>
  );
}
