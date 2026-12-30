/** Limits for the posts of one account. Times of day are local. */
export interface QueueRules {
  dailyLimit: number;
  spacingMinutes: number;
  /** HH:MM. Posts can start from here... */
  windowStart: string;
  /** ...until just before here. */
  windowEnd: string;
}

export const DEFAULT_QUEUE_RULES: QueueRules = {
  dailyLimit: 5,
  spacingMinutes: 60,
  windowStart: '08:00',
  windowEnd: '22:00',
};

export type SlotProblem = 'DAILY_LIMIT' | 'SPACING' | 'WINDOW';

const MINUTE = 60_000;

function isInteger(value: unknown, min: number, max: number): boolean {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

export function isQueueRules(value: unknown): value is QueueRules {
  if (typeof value !== 'object' || value === null) return false;
  const rules = value as Partial<Record<keyof QueueRules, unknown>>;
  const isTime = (time: unknown): time is string =>
    typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  return (
    isInteger(rules.dailyLimit, 1, 50) &&
    isInteger(rules.spacingMinutes, 0, 1440) &&
    isTime(rules.windowStart) &&
    isTime(rules.windowEnd) &&
    rules.windowStart < rules.windowEnd
  );
}

/** The given time of day on the same local day, or some days later. */
function atTime(day: Date, time: string, addDays = 0): Date {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + addDays, hours, minutes);
}

/** Why a post cannot go out at this time. taken: times of the account's other posts. */
export function checkSlot(time: Date, taken: Date[], rules: QueueRules): SlotProblem | null {
  if (time < atTime(time, rules.windowStart) || time >= atTime(time, rules.windowEnd)) {
    return 'WINDOW';
  }
  const sameDay = taken.filter((other) => other.toDateString() === time.toDateString());
  if (sameDay.length >= rules.dailyLimit) return 'DAILY_LIMIT';
  const spacing = rules.spacingMinutes * MINUTE;
  return taken.some((other) => Math.abs(other.getTime() - time.getTime()) < spacing)
    ? 'SPACING'
    : null;
}

/** First time from here on that follows the rules. */
export function nextFreeSlot(from: Date, taken: Date[], rules: QueueRules): Date {
  let slot = new Date(Math.ceil(from.getTime() / MINUTE) * MINUTE);
  // Ends: every step moves forward, and there is a last taken time.
  for (;;) {
    const problem = checkSlot(slot, taken, rules);
    if (problem === null) return slot;
    if (problem === 'SPACING') {
      const spacing = rules.spacingMinutes * MINUTE;
      const now = slot.getTime();
      const near = taken
        .map((other) => other.getTime())
        .filter((other) => Math.abs(other - now) < spacing);
      slot = new Date(Math.ceil((Math.max(...near) + spacing) / MINUTE) * MINUTE);
    } else {
      const today = atTime(slot, rules.windowStart);
      slot = slot < today ? today : atTime(slot, rules.windowStart, 1);
    }
  }
}

/**
 * Reads the value of a datetime-local input as local time. A time that the clock
 * skips in spring becomes the time one hour later.
 */
export function parseLocalTime(value: string): Date | null {
  const date = /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) ? new Date(value) : new Date(NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Value for a datetime-local input. */
export function toLocalInput(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return (
    `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}` +
    `T${two(date.getHours())}:${two(date.getMinutes())}`
  );
}
