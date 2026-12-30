import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { parseLocalTime, toLocalInput } from '../../../shared/scheduler/slots';
import type { SkippedTarget, WaitingTarget } from '../../../shared/scheduler/types';
import { AssistedButton } from '../assisted/AssistedButton';
import { call, errorText } from '../ipc';
import { useLiveData } from '../useLiveData';
import { formatTime } from './format';
import { SkippedList } from './SkippedList';

const SNOOZE_MINUTES = [15, 60];

function TargetRow({
  target,
  overdue,
}: {
  target: WaitingTarget;
  overdue: boolean;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [time, setTime] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<SkippedTarget[]>([]);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(t, err));
    }
  };
  const reschedule = (at: string | undefined): Promise<void> =>
    run(async () => {
      if (at === undefined) return setError(t('errors.INVALID_TIME'));
      setSkipped((await call('targets:schedule', { ids: [target.id], at })).skipped);
    });

  return (
    <li className="waiting">
      <div className="post">
        <Link className="post-link" to={`/posts/${target.postId}`}>
          <span className="post-text">{target.title || t('posts.untitled')}</span>
          <span className="muted">
            {target.accountName} · {formatTime(target.scheduledAt, i18n.language)}
            {target.snoozedUntil !== null &&
              ` · ${t('scheduler.snoozed', { time: formatTime(target.snoozedUntil, i18n.language) })}`}
          </span>
        </Link>
        {target.byHand && (
          <AssistedButton target={target} className="button primary" onError={setError} />
        )}
        {!overdue &&
          SNOOZE_MINUTES.map((minutes) => (
            <button
              key={minutes}
              className="button"
              onClick={() => void run(() => call('scheduler:snooze', { id: target.id, minutes }))}
            >
              {t('scheduler.snooze', { minutes })}
            </button>
          ))}
        {overdue && (
          <>
            {!target.byHand && (
              <button
                className="button primary"
                onClick={() => void run(() => call('scheduler:postNow', { id: target.id }))}
              >
                {t('scheduler.postNow')}
              </button>
            )}
            <button
              className="button"
              onClick={() => setTime(toLocalInput(new Date(Date.now() + 60 * 60 * 1000)))}
            >
              {t('scheduler.reschedule')}
            </button>
          </>
        )}
        <button
          className="button"
          onClick={() => void run(() => call('scheduler:skip', { id: target.id }))}
        >
          {t('scheduler.skip')}
        </button>
      </div>
      {time !== null && (
        <form
          className="actions"
          onSubmit={(event) => {
            event.preventDefault();
            void reschedule(parseLocalTime(time)?.toISOString());
          }}
        >
          <input
            type="datetime-local"
            aria-label={t('schedule.time')}
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
          <button className="button primary">{t('schedule.schedule')}</button>
        </form>
      )}
      {skipped.length > 0 && (
        <SkippedList skipped={skipped} onUseSlot={(_target, slot) => void reschedule(slot)} />
      )}
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

/** Posts that wait for the user: personal profiles that are due, and missed posts. */
export function WaitingPage(): React.JSX.Element {
  const { t } = useTranslation();
  const info = useLiveData('scheduler:get', 'posts:changed');
  const isEmpty = info?.due.length === 0 && info.overdue.length === 0;

  return (
    <>
      <Link to="/posts">{t('posts.back')}</Link>
      <h1>{t('scheduler.waiting')}</h1>
      {isEmpty && <p className="muted">{t('scheduler.nothingWaiting')}</p>}
      {info && info.due.length > 0 && (
        <section>
          <h2>{t('scheduler.dueTitle')}</h2>
          <ul className="post-list">
            {info.due.map((target) => (
              <TargetRow key={target.id} target={target} overdue={false} />
            ))}
          </ul>
        </section>
      )}
      {info && info.overdue.length > 0 && (
        <section>
          <h2>{t('scheduler.overdueTitle')}</h2>
          <p className="muted">{t('scheduler.overdueText')}</p>
          <ul className="post-list">
            {info.overdue.map((target) => (
              <TargetRow key={target.id} target={target} overdue />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
