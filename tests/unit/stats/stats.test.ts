import { describe, expect, it } from 'vitest';
import { readStats } from '../../../src/main/stats/handlers';
import { buildCsv, chartSeries, sum, type StatsAccount } from '../../../src/shared/stats/stats';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const ZONE = 'Asia/Ho_Chi_Minh';
const NOW = new Date('2026-12-29T03:00:00Z');

function setup() {
  const db = openDb();
  const t = setupPosts(db);
  const add = (
    account: Parameters<typeof t.target>[0],
    status: 'posted' | 'failed',
    at: string,
  ) => {
    const id = t.target(account, status, new Date(at));
    db.prepare('UPDATE post_targets SET status_changed_at = ? WHERE id = ?').run(at, id);
    return id;
  };
  return { ...t, db, add, read: (range = 7) => readStats(db, range, NOW, ZONE) };
}

const account = (key: string, posted: number[]): StatsAccount => ({
  ...{ key, name: key, platform: 'facebook', type: 'fanpage', deleted: false },
  ...{ posted, failed: posted.map(() => 0), skipped: posted.map(() => 0) },
});

describe('stats', () => {
  it('AC-1: counts by local day', () => {
    const t = setup();
    const a = t.account('A');
    t.add(a, 'posted', '2026-12-28T16:30:00.000Z');
    t.add(a, 'posted', '2026-12-22T05:00:00.000Z');
    t.add(a, 'failed', '2026-12-22T17:00:00.000Z');
    const { days, accounts } = t.read();
    expect(days).toHaveLength(7);
    expect([days[0], days[6]]).toEqual(['2026-12-23', '2026-12-29']);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      posted: [0, 0, 0, 0, 0, 1, 0],
      failed: [1, 0, 0, 0, 0, 0, 0],
    });
    expect(sum(t.read(30).accounts[0]?.posted ?? [])).toBe(2);
  });

  it('AC-2: a target counts once, when its status last changed', () => {
    const t = setup();
    t.clock.now = NOW;
    const id = t.target(t.account('A'), 'publishing', new Date('2026-12-01T00:00:00Z'));
    t.targets.recordResult(id, { ok: false, retryable: true, code: '1', message: 'x' });
    expect(t.read().accounts).toEqual([]);
    t.targets.transition(id, 'publishing');
    t.targets.recordResult(id, { ok: true, postId: '1', permalink: null });
    expect(t.read().accounts[0]).toMatchObject({
      posted: [0, 0, 0, 0, 0, 0, 1],
      failed: [0, 0, 0, 0, 0, 0, 0],
    });
  });

  it('AC-3: keeps deleted accounts and equal names apart', () => {
    const t = setup();
    const [a, b] = [t.account('Cà Phê'), t.account('Cà Phê', 'personal')];
    t.add(a, 'posted', '2026-12-28T01:00:00.000Z');
    t.add(b, 'posted', '2026-12-28T01:00:00.000Z');
    t.db.prepare('DELETE FROM accounts WHERE id = ?').run(a);
    const { accounts } = t.read();
    expect(accounts).toHaveLength(2);
    expect(accounts.find(({ key }) => key === a)).toMatchObject({
      ...{ name: 'Cà Phê', deleted: true, platform: 'facebook', type: 'fanpage' },
    });
    expect(accounts.find(({ key }) => key === b)?.deleted).toBe(false);
  });

  it('AC-4: sums the accounts after the first eight', () => {
    const all = Array.from({ length: 10 }, (_, index) => account(`a${index}`, [10 - index, 1]));
    const series = chartSeries(all, all);
    expect(series).toHaveLength(9);
    expect(series.map(({ slot }) => slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(series[8]).toMatchObject({ account: null, posted: [2 + 1, 2] });
  });

  it('keeps the color of an account when others are hidden', () => {
    const all = Array.from({ length: 10 }, (_, index) => account(`a${index}`, [10 - index]));
    const shown = all.filter(({ key }) => ['a3', 'a9'].includes(key));
    expect(chartSeries(all, shown).map(({ slot }) => slot)).toEqual([3, 0]);
  });

  it('AC-6, AC-7: writes one CSV line per day and account', () => {
    const accounts = [{ ...account('k', [2, 0]), name: 'Cà Phê, "Sài Gòn"', deleted: true }];
    expect(buildCsv({ days: ['2026-12-28', '2026-12-29'], accounts })).toBe(
      '\uFEFFdate,account_id,account,platform,type,posted,failed,skipped\r\n' +
        '2026-12-28,k,"Cà Phê, ""Sài Gòn"" (deleted)",facebook,fanpage,2,0,0\r\n' +
        '2026-12-29,k,"Cà Phê, ""Sài Gòn"" (deleted)",facebook,fanpage,0,0,0\r\n',
    );
  });

  it('neutralizes CSV formula prefixes in account names', () => {
    const accounts = [{ ...account('k', [1]), name: '=HYPERLINK("https://evil.test","x")' }];
    const csv = buildCsv({ days: ['2026-12-28'], accounts });
    expect(csv).toContain(`"'=HYPERLINK(""https://evil.test"",""x"")"`);
  });
});
