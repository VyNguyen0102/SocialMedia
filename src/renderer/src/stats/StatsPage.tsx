import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PLATFORM_NAMES } from '../../../shared/accounts/types';
import {
  chartSeries,
  STATS_RANGES,
  STATS_STATUSES,
  sum,
  type StatsAccount,
  type StatsRange,
} from '../../../shared/stats/stats';
import { useAccounts } from '../accounts/useAccounts';
import { call, errorText } from '../ipc';
import { PostsHeader } from '../posts/PostsHeader';
import { useLiveQuery } from '../useLiveQuery';
import { PostsChart } from './PostsChart';

export function StatsPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [range, setRange] = useState<StatsRange>(7);
  const [accountKey, setAccountKey] = useState('');
  const [tagId, setTagId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => call('stats:get', { range }), [range]);
  const data = useLiveQuery(load, 'posts:changed');
  const accounts = useAccounts();

  const activeAccount =
    data?.accounts.some(({ key }) => key === accountKey) === true ? accountKey : '';
  const activeTag = accounts?.tags.some(({ id }) => id === tagId) === true ? tagId : '';
  const nameOf = ({ name, deleted }: StatsAccount): string =>
    deleted ? t('stats.deleted', { name }) : name;
  const shown = (data?.accounts ?? []).filter(
    ({ key }) =>
      (activeAccount === '' || key === activeAccount) &&
      (activeTag === '' ||
        accounts?.accounts.find(({ id }) => id === key)?.tagIds.includes(activeTag) === true),
  );
  const series = chartSeries(data?.accounts ?? [], shown);

  const save = async (): Promise<void> => {
    setError(null);
    try {
      await call('stats:export', { range, keys: shown.map(({ key }) => key) });
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <>
      <PostsHeader />
      <div className="toolbar">
        <div className="segmented" role="radiogroup" aria-label={t('stats.range')}>
          {STATS_RANGES.map((days) => (
            <label key={days}>
              <input
                type="radio"
                name="range"
                checked={range === days}
                onChange={() => setRange(days)}
              />
              {t('stats.days', { count: days })}
            </label>
          ))}
        </div>
        <select
          aria-label={t('status.account')}
          value={activeAccount}
          onChange={(event) => setAccountKey(event.target.value)}
        >
          <option value="">{t('calendar.allAccounts')}</option>
          {data?.accounts.map((account) => (
            <option key={account.key} value={account.key}>
              {nameOf(account)} · {t(`accounts.type.${account.type}`)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('tags.tags')}
          value={activeTag}
          onChange={(event) => setTagId(event.target.value)}
        >
          <option value="">{t('calendar.allTags')}</option>
          {accounts?.tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
        <button className="button" disabled={shown.length === 0} onClick={() => void save()}>
          {t('stats.export')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && shown.length === 0 && <p className="muted">{t('stats.empty')}</p>}
      {data && shown.length > 0 && (
        <>
          {series.length > 0 ? (
            <PostsChart
              days={data.days}
              series={series}
              labelOf={({ account }) =>
                account
                  ? `${nameOf(account)} · ${t(`accounts.type.${account.type}`)}`
                  : t('stats.others')
              }
            />
          ) : (
            <p className="muted">{t('stats.nothingPosted')}</p>
          )}
          <table className="status-table">
            <thead>
              <tr>
                <th>{t('status.account')}</th>
                <th>{t('stats.platform')}</th>
                <th>{t('stats.type')}</th>
                {STATS_STATUSES.map((status) => (
                  <th key={status}>{t(`posts.status.${status}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((account) => (
                <tr key={account.key}>
                  <td>{nameOf(account)}</td>
                  <td>{PLATFORM_NAMES[account.platform]}</td>
                  <td>{t(`accounts.type.${account.type}`)}</td>
                  {STATS_STATUSES.map((status) => (
                    <td key={status}>{sum(account[status])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
