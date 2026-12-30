import { useTranslation } from 'react-i18next';
import type { SkippedTarget } from '../../../shared/scheduler/types';
import { formatTime, skipReasonText } from './format';

interface SkippedListProps {
  skipped: SkippedTarget[];
  /** Shows a button that takes the suggested time. */
  onUseSlot?: (target: SkippedTarget, slot: string) => void;
}

/** Accounts that could not be scheduled, with the reason. */
export function SkippedList({ skipped, onUseSlot }: SkippedListProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  return (
    <ul className="skipped-list" role="alert">
      {skipped.map((target) => {
        const slot = target.suggestedSlot;
        const time = slot === null ? '' : formatTime(slot, i18n.language);
        return (
          <li key={target.id}>
            <strong>{target.accountName}</strong>: {skipReasonText(t, target.reason)}{' '}
            {slot !== null &&
              (onUseSlot ? (
                <button type="button" className="link" onClick={() => onUseSlot(target, slot)}>
                  {t('schedule.useSlot', { time })}
                </button>
              ) : (
                <span className="muted">{t('schedule.nextFree', { time })}</span>
              ))}
          </li>
        );
      })}
    </ul>
  );
}
