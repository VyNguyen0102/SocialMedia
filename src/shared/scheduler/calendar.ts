/** The local days that a view shows. Weeks start on Monday. */
export function daysOfView(view: 'month' | 'week', date: Date): Date[] {
  const first =
    view === 'month' ? new Date(date.getFullYear(), date.getMonth(), 1) : new Date(date);
  const back = (first.getDay() + 6) % 7;
  const day = (offset: number): Date =>
    new Date(first.getFullYear(), first.getMonth(), first.getDate() - back + offset);
  let count = 7;
  if (view === 'month') {
    const days = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    count = Math.ceil((back + days) / 7) * 7;
  }
  return Array.from({ length: count }, (_, offset) => day(offset));
}

/** The same time of day on another local day. */
export function moveToDay(time: Date, day: Date): Date {
  return new Date(
    ...([day.getFullYear(), day.getMonth(), day.getDate()] as const),
    ...([time.getHours(), time.getMinutes()] as const),
  );
}

/** Places items that share a time side by side. Times are minutes of the day. */
export function layOutDay(starts: number[], length: number): { lane: number; lanes: number }[] {
  const order = starts.map((start, index) => ({ start, index })).sort((a, b) => a.start - b.start);
  const result = starts.map(() => ({ lane: 0, lanes: 1 }));
  let ends: number[] = [];
  let group: number[] = [];
  const close = (): void => {
    for (const index of group) {
      const place = result[index];
      if (place) place.lanes = ends.length;
    }
    ends = [];
    group = [];
  };
  for (const { start, index } of order) {
    if (ends.every((end) => end <= start)) close();
    const free = ends.findIndex((end) => end <= start);
    const lane = free === -1 ? ends.length : free;
    ends[lane] = start + length;
    group.push(index);
    result[index] = { lane, lanes: 1 };
  }
  close();
  return result;
}
