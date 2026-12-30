import type { AccountType, Platform } from '../accounts/types';

export const STATS_RANGES = [7, 30] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

export const STATS_STATUSES = ['posted', 'failed', 'skipped'] as const;
export type StatsStatus = (typeof STATS_STATUSES)[number];

export interface StatsAccount {
  /** The account's id; it stays the same after the account is deleted. */
  key: string;
  name: string;
  platform: Platform;
  type: AccountType;
  deleted: boolean;
  /** One number per day. */
  posted: number[];
  failed: number[];
  skipped: number[];
}

export interface StatsData {
  /** Local days as YYYY-MM-DD, oldest first. */
  days: string[];
  /** Only accounts with a result in these days, in the order of their names. */
  accounts: StatsAccount[];
}

/** One target with a result. */
export interface StatsRow extends Pick<StatsAccount, 'key' | 'name' | 'platform' | 'type'> {
  status: StatsStatus;
  /** ISO time. */
  changedAt: string;
  deleted: boolean;
}

export interface ChartSeries {
  /** null: the sum of the accounts without a series of their own. */
  account: StatsAccount | null;
  /** Index of its color. */
  slot: number;
  posted: number[];
}

/** One per color that people can tell apart. */
export const MAX_SERIES = 8;

const DAY_MS = 86_400_000;

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function dayFormat(timeZone?: string): (time: Date) => string {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  const format = new Intl.DateTimeFormat('en-US', { ...options, ...(timeZone && { timeZone }) });
  return (time) => {
    const parts = Object.fromEntries(format.formatToParts(time).map((p) => [p.type, p.value]));
    return `${parts['year']}-${parts['month']}-${parts['day']}`;
  };
}

/** timeZone: an IANA name; the computer's own by default. */
export function countByDay(
  rows: StatsRow[],
  range: number,
  now: Date,
  timeZone?: string,
): StatsData {
  const dayOf = dayFormat(timeZone);
  // Calendar days, so a day of 23 or 25 hours changes nothing.
  const today = Date.parse(`${dayOf(now)}T00:00:00Z`);
  const days = Array.from({ length: range }, (_, index) =>
    new Date(today - (range - 1 - index) * DAY_MS).toISOString().slice(0, 10),
  );
  const accounts = new Map<string, StatsAccount>();
  for (const { status, changedAt, ...account } of rows) {
    const day = days.indexOf(dayOf(new Date(changedAt)));
    if (day === -1) continue;
    const none = (): number[] => days.map(() => 0);
    const counts = accounts.get(account.key) ?? {
      ...account,
      ...{ posted: none(), failed: none(), skipped: none() },
    };
    counts[status][day] = (counts[status][day] ?? 0) + 1;
    accounts.set(account.key, counts);
  }
  return {
    days,
    accounts: [...accounts.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
    ),
  };
}

function ranked(accounts: StatsAccount[]): StatsAccount[] {
  return accounts
    .filter(({ posted }) => sum(posted) > 0)
    .sort((a, b) => sum(b.posted) - sum(a.posted) || a.name.localeCompare(b.name));
}

/** The accounts with most posts, then the others as one series. */
export function chartSeries(all: StatsAccount[], shown: StatsAccount[]): ChartSeries[] {
  const order = ranked(shown);
  const top = order.slice(0, MAX_SERIES);
  const others = order.slice(MAX_SERIES);
  // An account keeps its color when a filter hides other accounts.
  const colors = ranked(all).slice(0, MAX_SERIES);
  const own = top.map((account) => colors.findIndex(({ key }) => key === account.key));
  const free = colors.map((_, slot) => slot).filter((slot) => !own.includes(slot));
  const series: ChartSeries[] = top.map((account, index) => {
    const slot = own[index] ?? -1;
    return { account, slot: slot === -1 ? (free.shift() ?? 0) : slot, posted: account.posted };
  });
  if (others.length > 0) {
    const posted = (others[0]?.posted ?? []).map((_, day) =>
      sum(others.map((account) => account.posted[day] ?? 0)),
    );
    series.push({ account: null, slot: MAX_SERIES, posted });
  }
  return series;
}

function csvField(value: string | number): string {
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One line per day and account, for Excel. */
export function buildCsv({ days, accounts }: StatsData): string {
  const header = ['date', 'account_id', 'account', 'platform', 'type', ...STATS_STATUSES];
  const lines = days.flatMap((day, index) =>
    accounts.map((account) => [
      ...[day, account.key, account.name + (account.deleted ? ' (deleted)' : '')],
      ...[account.platform, account.type],
      ...STATS_STATUSES.map((status) => account[status][index] ?? 0),
    ]),
  );
  return `\uFEFF${[header, ...lines].map((line) => `${line.map(csvField).join(',')}\r\n`).join('')}`;
}
