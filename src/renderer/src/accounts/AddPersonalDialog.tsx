import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

export function AddPersonalDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    try {
      await call('accounts:addPersonal', { name });
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog title={t('accounts.addPersonal')} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{t('personal.name')}</span>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <p className="muted">{t('personal.hint')}</p>
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="button primary">{t('personal.submit')}</button>
        </div>
      </form>
    </Dialog>
  );
}
