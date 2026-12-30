import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkSlot,
  DEFAULT_QUEUE_RULES as rules,
  isQueueRules,
  nextFreeSlot,
  parseLocalTime,
  toLocalInput,
} from '../../../src/shared/scheduler/slots';

const zone = process.env['TZ'];
beforeAll(() => void (process.env['TZ'] = 'Europe/Berlin'));
afterAll(() => {
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
});

const at = (text: string): Date => {
  const time = parseLocalTime(text);
  if (!time) throw new Error(text);
  return time;
};
const next = (from: string, taken: string[], changes = {}) =>
  toLocalInput(nextFreeSlot(at(from), taken.map(at), { ...rules, ...changes }));

describe('queue rules', () => {
  it('TC-2: daily limit', () => {
    const day = ['2027-01-10T09:00', '2027-01-10T11:00', '2027-01-10T13:00'];
    const limits = { ...rules, dailyLimit: 3 };
    expect(checkSlot(at('2027-01-10T15:00'), day.map(at), limits)).toBe('DAILY_LIMIT');
    expect(next('2027-01-10T15:00', day, limits)).toBe('2027-01-11T08:00');
  });

  it('TC-3: spacing, before and after another post', () => {
    const taken = [at('2027-01-10T10:00')];
    expect(checkSlot(at('2027-01-10T10:30'), taken, rules)).toBe('SPACING');
    expect(checkSlot(at('2027-01-10T09:30'), taken, rules)).toBe('SPACING');
    expect(checkSlot(at('2027-01-10T11:00'), taken, rules)).toBeNull();
    expect(next('2027-01-10T10:30', ['2027-01-10T10:00'])).toBe('2027-01-10T11:00');
    expect(next('2027-01-10T10:30', ['2027-01-10T10:00', '2027-01-10T11:30'])).toBe(
      '2027-01-10T12:30',
    );
  });

  it('TC-4: posting window', () => {
    expect(checkSlot(at('2027-01-10T07:59'), [], rules)).toBe('WINDOW');
    expect(checkSlot(at('2027-01-10T22:00'), [], rules)).toBe('WINDOW');
    expect(next('2027-01-10T03:00', [])).toBe('2027-01-10T08:00');
    expect(next('2027-01-31T21:30', ['2027-01-31T21:00'])).toBe('2027-02-01T08:00');
  });

  it('accepts only sensible limits', () => {
    expect(isQueueRules(rules)).toBe(true);
    for (const wrong of [
      ...[{ dailyLimit: 0 }, { dailyLimit: 51 }, { dailyLimit: 1.5 }, { spacingMinutes: -1 }],
      ...[{ windowStart: '22:00' }, { windowEnd: '25:00' }, { windowEnd: '' }],
    ]) {
      expect(isQueueRules({ ...rules, ...wrong })).toBe(false);
    }
  });
});

it('TC-7: a local time that the clock skips', () => {
  const time = at('2027-03-28T02:30');
  expect(toLocalInput(time)).toBe('2027-03-28T03:30');
  expect(time.toISOString()).toBe('2027-03-28T01:30:00.000Z');
  // The window follows the local clock on that day.
  expect(next('2027-03-28T01:00', [])).toBe('2027-03-28T08:00');
  expect(parseLocalTime('')).toBeNull();
});
