import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PLATFORM_NAMES, type Platform } from '../../../shared/accounts/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

const TITLES = {
  facebook: 'accounts.addPersonal',
  instagram: 'instagram.add',
  threads: 'threads.add',
} as const;

/** Adds an account that the user logs in to on the website, without an App ID. */
export function AddPersonalDialog({
  platform,
  onUseApi,
  onClose,
}: {
  platform: Platform;
  /** Offers the official API for the same platform. */
  onUseApi?: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    try {
      await call('accounts:addPersonal', { platform, name });
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog title={t(TITLES[platform])} onClose={onClose}>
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
        <p className="muted">{t('personal.hint', { site: PLATFORM_NAMES[platform] })}</p>
        {onUseApi && (
          <div className="field">
            <p className="muted">{t('personal.byHand')}</p>
            <div>
              <button type="button" className="link" onClick={onUseApi}>
                {t('personal.useApi')}
              </button>
            </div>
          </div>
        )}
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
