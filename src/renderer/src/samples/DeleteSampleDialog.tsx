import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Sample } from '../../../shared/samples/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

export function DeleteSampleDialog({
  sample,
  onClose,
}: {
  sample: Sample;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);

  const confirm = async (): Promise<void> => {
    try {
      await call('samples:delete', { id: sample.id });
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog title={t('samples.deleteTitle')} onClose={onClose}>
      <p className="post-text">{sample.text}</p>
      <p>{t('samples.deleteConfirm')}</p>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="button danger" onClick={() => void confirm()}>
          {t('common.delete')}
        </button>
      </div>
    </Dialog>
  );
}
