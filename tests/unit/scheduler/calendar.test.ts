import { expect, it } from 'vitest';
import { daysOfView, layOutDay, moveToDay } from '../../../src/shared/scheduler/calendar';
import { toLocalInput } from '../../../src/shared/scheduler/slots';

const names = (view: 'month' | 'week', date: Date) =>
  daysOfView(view, date).map((day) => toLocalInput(day).slice(5, 10));

it('shows whole weeks from Monday', () => {
  const month = names('month', new Date(2027, 0, 20));
  expect([month.length, month[0], month.at(-1)]).toEqual([35, '12-28', '01-31']);
  expect(names('month', new Date(2027, 7, 1))).toHaveLength(42);
  expect(names('month', new Date(2027, 1, 28))).toHaveLength(28);
  // A Sunday belongs to the week before.
  const week = names('week', new Date(2027, 0, 10));
  expect([week.length, week[0], week.at(-1)]).toEqual([7, '01-04', '01-10']);
});

it('keeps the time of day on another day', () => {
  const moved = moveToDay(new Date(2027, 0, 10, 9, 5), new Date(2027, 0, 12));
  expect(toLocalInput(moved)).toBe('2027-01-12T09:05');
});

it('puts items with a shared time side by side', () => {
  expect(layOutDay([600, 540, 610, 640], 30)).toEqual([
    { lane: 0, lanes: 2 },
    { lane: 0, lanes: 1 },
    { lane: 1, lanes: 2 },
    { lane: 0, lanes: 1 },
  ]);
  expect(layOutDay([], 30)).toEqual([]);
});
