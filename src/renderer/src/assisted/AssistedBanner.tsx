import { useTranslation } from 'react-i18next';
import type { AssistedInfo, AssistedOutcome } from '../../../shared/assisted/types';
import { call } from '../ipc';

/** Tells the user what to do on the website, above its page. */
export function AssistedBanner({
  flow,
  accountName,
}: {
  flow: AssistedInfo;
  accountName: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const finish = (outcome: AssistedOutcome): void =>
    void call('assisted:finish', { id: flow.targetId, outcome });
  return (
    <div className="assisted" role="status">
      <div>
        <strong>{accountName}: </strong>
        {flow.phase === 'working' && t('assisted.working')}
        {flow.phase === 'review' && t(`assisted.review.${flow.platform}`)}
        {flow.stop !== null && t(`assisted.stop.${flow.stop}`)}
        {flow.problem !== null && (
          <p>
            {flow.problem === 'COMPOSER'
              ? t(`assisted.composer.${flow.platform}`)
              : flow.problem === 'MEDIA' && flow.platform === 'instagram'
                ? t('assisted.instagramMedia')
                : t(`assisted.problem.${flow.problem}`)}
          </p>
        )}
        {flow.missingFiles.length > 0 && (
          <p>{t('assisted.missing', { files: flow.missingFiles.join(', ') })}</p>
        )}
        {flow.busy && <p className="warning-text">{t('assisted.busy')}</p>}
        {flow.selectorsInvalid && <p className="warning-text">{t('assisted.selectorsInvalid')}</p>}
      </div>
      <div className="actions">
        {flow.phase === 'review' && (
          <>
            <button className="button primary" onClick={() => finish('posted')}>
              {t('assisted.posted')}
            </button>
            <button className="button" onClick={() => finish('skipped')}>
              {t('scheduler.skip')}
            </button>
          </>
        )}
        <button className="button" onClick={() => finish('cancelled')}>
          {flow.phase === 'stopped' ? t('common.close') : t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
