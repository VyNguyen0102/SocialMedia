import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseLocalTime, toLocalInput } from '../../../shared/scheduler/slots';
import { Dialog } from '../components/Dialog';

interface BulkRescheduleDialogProps {
  count: number;
  onReschedule: (at: string) => void;
  onClose: () => void;
}

export function BulkRescheduleDialog({
  count,
  onReschedule,
  onClose,
}: BulkRescheduleDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [time, setTime] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60 * 1000)));
  const [error, setError] = useState(false);
  return (
    <Dialog title={t('status.rescheduleTitle', { count })} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const at = parseLocalTime(time);
          if (at === null || at.getTime() < Date.now() + 60_000) setError(true);
          else onReschedule(at.toISOString());
        }}
      >
        <label className="field">
          <span>{t('schedule.time')}</span>
          <input
            type="datetime-local"
            value={time}
            onChange={(event) => {
              setTime(event.target.value);
              setError(false);
            }}
          />
        </label>
        {error && <p role="alert">{t('status.futureTime')}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="button primary">{t('scheduler.reschedule')}</button>
        </div>
      </form>
    </Dialog>
  );
}
