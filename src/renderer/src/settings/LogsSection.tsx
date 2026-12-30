import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LOG_LEVELS,
  type LogEntry,
  type LogLevel,
  type LogPage,
} from '../../../shared/logging/types';
import { call, errorText } from '../ipc';

function LogRow({ entry }: { entry: LogEntry }): React.JSX.Element {
  const [firstLine, ...rest] = entry.text.split('\n');
  const head = (
    <>
      <time className="muted">{entry.time}</time>
      <span className="log-level" data-level={entry.level}>
        {entry.level}
      </span>
      <span>{firstLine}</span>
    </>
  );
  return (
    <li>
      {rest.length === 0 ? (
        <div className="log-head">{head}</div>
      ) : (
        <details>
          <summary className="log-head">{head}</summary>
          <pre>{rest.join('\n')}</pre>
        </details>
      )}
    </li>
  );
}

export function LogsSection(): React.JSX.Element {
  const { t } = useTranslation();
  const [level, setLevel] = useState<LogLevel | 'all'>('all');
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<LogPage | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const show = (next: LogPage): void => {
      if (current) setPage(next);
    };
    call('logs:read', { level }).then(show, (err: unknown) =>
      show({ entries: [], malformedLines: 0, error: errorText(t, err) }),
    );
    return () => {
      current = false;
    };
  }, [level, refresh, t]);

  const openFolder = async (): Promise<void> => {
    const error = await call('logs:openFolder').catch((err: unknown) => errorText(t, err));
    setFolderError(error || null);
  };

  return (
    <>
      <div className="toolbar">
        <select
          aria-label={t('settings.logs.level')}
          value={level}
          onChange={(event) => setLevel(event.target.value as LogLevel | 'all')}
        >
          <option value="all">{t('settings.logs.all')}</option>
          {LOG_LEVELS.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <button className="button" onClick={() => setRefresh(refresh + 1)}>
          {t('settings.logs.refresh')}
        </button>
        <button className="button" onClick={() => void openFolder()}>
          {t('settings.logs.openFolder')}
        </button>
      </div>
      {folderError !== null && (
        <p role="alert">{t('settings.logs.folderError', { error: folderError })}</p>
      )}
      {page && page.error !== null && (
        <p role="alert">{t('settings.logs.readError', { reason: page.error })}</p>
      )}
      {page && page.malformedLines > 0 && (
        <p className="muted">{t('settings.logs.malformed', { count: page.malformedLines })}</p>
      )}
      {page?.entries.length === 0 && <p className="muted">{t('settings.logs.empty')}</p>}
      <ol className="log-list">
        {page?.entries.map((entry, index) => (
          <LogRow key={`${entry.time}-${index}`} entry={entry} />
        ))}
      </ol>
    </>
  );
}
