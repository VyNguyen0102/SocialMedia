import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountRow } from '../../../shared/accounts/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

interface DeleteAccountDialogProps {
  account: AccountRow;
  onClose: () => void;
}

export function DeleteAccountDialog({
  account,
  onClose,
}: DeleteAccountDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  /** Null until the main process has answered. */
  const [blocking, setBlocking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call('accounts:countBlocking', { id: account.id }).then(setBlocking, (err: unknown) =>
      setError(errorText(t, err)),
    );
  }, [account.id, t]);

  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      const result = await call('accounts:delete', { id: account.id });
      if (result.deleted) onClose();
      else setBlocking(result.blocking);
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };

  return (
    <Dialog title={t('deleteAccount.title')} onClose={onClose}>
      {blocking !== null && (
        <p>
          {blocking > 0
            ? t('deleteAccount.blocked', { count: blocking })
            : t('deleteAccount.confirm', { name: account.name })}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        {blocking === 0 && (
          <button className="button danger" disabled={busy} onClick={() => void confirm()}>
            {t('common.delete')}
          </button>
        )}
      </div>
    </Dialog>
  );
}
