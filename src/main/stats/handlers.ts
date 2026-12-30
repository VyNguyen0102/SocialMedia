import { writeFile } from 'node:fs/promises';
import {
  buildCsv,
  countByDay,
  STATS_RANGES,
  type StatsData,
  type StatsRange,
  type StatsRow,
} from '../../shared/stats/stats';
import type { Db } from '../db/database';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';

const DAY_MS = 86_400_000;

export function readStats(db: Db, range: number, now: Date, timeZone?: string): StatsData {
  if (!STATS_RANGES.includes(range as StatsRange)) throw new Error('Unknown range');
  const rows = db
    .prepare<[string], Omit<StatsRow, 'deleted'> & { deleted: number }>(
      `SELECT t.status, t.status_changed_at AS changedAt, t.account_key AS key,
         COALESCE(a.name, t.account_name) AS name, t.account_platform AS platform,
         t.account_type AS type, a.id IS NULL AS deleted
       FROM post_targets t LEFT JOIN accounts a ON a.id = t.account_id
       WHERE t.status IN ('posted', 'failed', 'skipped') AND t.status_changed_at >= ?
       ORDER BY t.status_changed_at`,
    )
    // One day more than needed; countByDay knows the local days.
    .all(new Date(now.getTime() - (range + 1) * DAY_MS).toISOString());
  return countByDay(
    rows.map((row) => ({ ...row, deleted: row.deleted === 1 })),
    range,
    now,
    timeZone,
  );
}

export function createStatsHandlers(
  getDb: () => Db,
  /** Asks where to save the file; null if canceled. */
  chooseTarget: (name: string) => Promise<string | null>,
): IpcHandlers {
  return {
    'stats:get': (_event, { range }) => toIpcResult(() => readStats(getDb(), range, new Date())),
    'stats:export': (_event, { range, keys }) =>
      toIpcResultAsync(async () => {
        const { days, accounts } = readStats(getDb(), range, new Date());
        const path = await chooseTarget(`stats-${days[0]}-${days.at(-1)}.csv`);
        if (path === null) return false;
        const chosen = accounts.filter(({ key }) => keys.includes(key));
        await writeFile(path, buildCsv({ days, accounts: chosen }));
        return true;
      }),
  };
}
