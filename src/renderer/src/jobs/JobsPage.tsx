import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canRetryDownload, isActive, type VideoJob } from '../../../shared/ai/videos';
import { thumbUrl } from '../../../shared/media/types';
import { call, errorText } from '../ipc';
import { useMedia } from '../media/useMedia';
import { useLiveData } from '../useLiveData';

export function JobsPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const jobs = useLiveData('jobs:list', 'jobs:changed') ?? [];
  const library = useMedia() ?? [];
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (id: string, channel: 'jobs:cancel' | 'jobs:retryDownload'): Promise<void> => {
    setBusyId(id);
    setError(null);
    try {
      await call(channel, { id });
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusyId(null);
  };
  const statusText = ({ status, progress, queuePosition }: VideoJob): string => {
    if (status !== 'running') return t(`jobs.status.${status}`);
    if (queuePosition !== null) return t('jobs.inQueue', { position: queuePosition });
    return progress === null ? t('jobs.status.running') : `${progress}%`;
  };

  return (
    <>
      <h1>{t('jobs.title')}</h1>
      {error && <p role="alert">{error}</p>}
      {jobs.length === 0 && <p className="muted">{t('jobs.none')}</p>}
      <ul className="account-list">
        {jobs.map((job) => {
          const video = library.find(({ id }) => id === job.mediaId);
          return (
            <li key={job.id} className="account">
              {video && <img className="job-thumb" src={thumbUrl(video.sha256)} alt="" />}
              <span className="account-main">
                <span className="account-name job-prompt">{job.prompt}</span>
                <span className="muted">
                  {new Date(job.createdAt).toLocaleString(i18n.language)} · {statusText(job)}
                </span>
                {isActive(job) && (
                  <progress
                    aria-label={t('jobs.progress')}
                    max={100}
                    value={job.progress ?? undefined}
                  />
                )}
                {job.errorCode && (
                  <span role="alert">
                    {t(`jobs.error.${job.errorCode}`, { detail: job.error ?? '' })}
                  </span>
                )}
                {job.mayCharge && <span className="warning-text">{t('jobs.mayCharge')}</span>}
              </span>
              {isActive(job) && (
                <button
                  className="button"
                  disabled={busyId === job.id}
                  onClick={() => void run(job.id, 'jobs:cancel')}
                >
                  {t('common.cancel')}
                </button>
              )}
              {canRetryDownload(job) && (
                <button
                  className="button"
                  disabled={busyId === job.id}
                  onClick={() => void run(job.id, 'jobs:retryDownload')}
                >
                  {t('jobs.retryDownload')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
