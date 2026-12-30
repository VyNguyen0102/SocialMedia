import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountRow } from '../../../shared/accounts/types';
import type { QueueRules } from '../../../shared/scheduler/slots';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

export function QueueRulesDialog({
  account,
  onClose,
}: {
  account: AccountRow;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [rules, setRules] = useState<QueueRules | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call('accounts:getQueueRules', { id: account.id }).then(setRules, (err: unknown) =>
      setError(errorText(t, err)),
    );
  }, [account.id, t]);

  const save = async (next: QueueRules): Promise<void> => {
    try {
      await call('accounts:setQueueRules', { id: account.id, rules: next });
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog title={t('queue.title', { name: account.name })} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (rules) void save(rules);
        }}
      >
        {rules && (
          <>
            <label className="field">
              <span>{t('queue.dailyLimit')}</span>
              <input
                type="number"
                min={1}
                max={50}
                required
                value={rules.dailyLimit}
                onChange={(event) => setRules({ ...rules, dailyLimit: Number(event.target.value) })}
              />
            </label>
            <label className="field">
              <span>{t('queue.spacing')}</span>
              <input
                type="number"
                min={0}
                max={1440}
                required
                value={rules.spacingMinutes}
                onChange={(event) =>
                  setRules({ ...rules, spacingMinutes: Number(event.target.value) })
                }
              />
            </label>
            <label className="field">
              <span>{t('queue.from')}</span>
              <input
                type="time"
                required
                value={rules.windowStart}
                onChange={(event) => setRules({ ...rules, windowStart: event.target.value })}
              />
            </label>
            <label className="field">
              <span>{t('queue.until')}</span>
              <input
                type="time"
                required
                value={rules.windowEnd}
                onChange={(event) => setRules({ ...rules, windowEnd: event.target.value })}
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="button primary" disabled={!rules}>
            {t('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
