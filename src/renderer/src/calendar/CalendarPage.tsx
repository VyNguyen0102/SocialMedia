import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AccountRow } from '../../../shared/accounts/types';
import { titleText } from '../../../shared/posts/rules';
import { daysOfView, layOutDay, moveToDay } from '../../../shared/scheduler/calendar';
import { toLocalInput } from '../../../shared/scheduler/slots';
import { canSchedule } from '../../../shared/scheduler/status';
import type { SkippedTarget, TargetRow } from '../../../shared/scheduler/types';
import { Avatar } from '../accounts/Avatar';
import { useAccounts } from '../accounts/useAccounts';
import { call, errorText } from '../ipc';
import { SkippedList } from '../scheduler/SkippedList';
import { useLiveData } from '../useLiveData';
import { useLiveQuery } from '../useLiveQuery';

type View = 'month' | 'week';
/** What the user drags: one target, or the draft targets of a post. */
type Dragged = { ids: string[]; time: Date | null };

const HOUR_PX = 48;
const ITEM_MINUTES = 30;
const DRAFT_HOUR = 9;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

interface ItemProps {
  item: TargetRow;
  account: AccountRow | undefined;
  style?: React.CSSProperties;
  onDrag: (dragged: Dragged | null) => void;
}

function CalendarItem({ item, account, style, onDrag }: ItemProps): React.JSX.Element {
  const { t } = useTranslation();
  const time = new Date(item.time ?? '');
  const clock = toLocalInput(time).slice(11);
  const title = item.title || t('posts.untitled');
  return (
    <Link
      to={`/posts/${item.postId}`}
      className="calendar-item"
      data-status={item.status}
      style={style}
      title={`${clock} · ${item.accountName} · ${t(`posts.status.${item.status}`)}\n${title}`}
      draggable={canSchedule(item.status)}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        onDrag({ ids: [item.id], time });
      }}
      onDragEnd={() => onDrag(null)}
    >
      {account && <Avatar account={account} />}
      <span className="calendar-text">
        <strong>{clock}</strong> {title}
      </span>
    </Link>
  );
}

function useItems(from: string, to: string): TargetRow[] {
  const load = useCallback(() => call('targets:between', { from, to }), [from, to]);
  return useLiveQuery(load, 'posts:changed') ?? [];
}

export function CalendarPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View>('month');
  const [date, setDate] = useState(() => new Date());
  const [accountId, setAccountId] = useState('');
  const [tagId, setTagId] = useState('');
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [refused, setRefused] = useState<{ skipped: SkippedTarget[]; single: boolean } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const accountsData = useAccounts();
  const accounts = accountsData?.accounts ?? [];
  const posts = useLiveData('posts:list', 'posts:changed');
  const days = daysOfView(view, date);
  const from = days[0]?.toISOString() ?? '';
  const lastDay = days[days.length - 1] ?? date;
  const to = new Date(
    ...([lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1] as const),
  ).toISOString();
  const items = useItems(from, to);

  const weekRef = useCallback((element: HTMLDivElement | null) => {
    // Opens at the time when posts usually start.
    if (element && element.scrollTop === 0) element.scrollTop = 7 * HOUR_PX;
  }, []);

  const accountOf = (id: string | null): AccountRow | undefined =>
    accounts.find((account) => account.id === id);
  const isShown = (id: string | null): boolean =>
    (accountId === '' || id === accountId) &&
    (tagId === '' || accountOf(id)?.tagIds.includes(tagId) === true);
  const itemsOf = (day: Date): TargetRow[] =>
    items.filter(
      (item) =>
        isShown(item.accountId) && new Date(item.time ?? '').toDateString() === day.toDateString(),
    );
  const drafts = (posts ?? []).flatMap((post) => {
    const targets = post.targets.filter(
      (target) => target.status === 'draft' && isShown(target.accountId),
    );
    return targets.length === 0 ? [] : [{ post, targets }];
  });

  const schedule = async (ids: string[], at: Date): Promise<void> => {
    setError(null);
    setRefused(null);
    try {
      const { skipped } = await call('targets:schedule', {
        ...{ ids, at: at.toISOString(), atomic: true },
      });
      if (skipped.length > 0) setRefused({ skipped, single: ids.length === 1 });
    } catch (err) {
      setError(errorText(t, err));
    }
  };
  const dropOn = (at: Date): void => {
    if (dragged) void schedule(dragged.ids, at);
    setDragged(null);
  };
  const allowDrop = (event: React.DragEvent): void => {
    if (dragged) event.preventDefault();
  };
  const move = (step: number): void => {
    const [year, month, day] = [date.getFullYear(), date.getMonth(), date.getDate()];
    setDate(
      view === 'month' ? new Date(year, month + step, 1) : new Date(year, month, day + 7 * step),
    );
  };
  const today = new Date().toDateString();
  const dayTitle = (day: Date): string =>
    day.toLocaleDateString(i18n.language, { weekday: 'short', day: 'numeric', month: 'numeric' });

  return (
    <div className="calendar">
      <header className="page-header">
        <h1>{t('nav.calendar')}</h1>
        <div className="actions">
          <button className="button" aria-label={t('calendar.previous')} onClick={() => move(-1)}>
            ←
          </button>
          <strong className="calendar-title">
            {view === 'month'
              ? date.toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' })
              : `${dayTitle(days[0] ?? date)} – ${dayTitle(lastDay)}`}
          </strong>
          <button className="button" aria-label={t('calendar.next')} onClick={() => move(1)}>
            →
          </button>
          <button className="button" onClick={() => setDate(new Date())}>
            {t('calendar.today')}
          </button>
          {(['month', 'week'] as const).map((id) => (
            <button
              key={id}
              className="tag-button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
            >
              {t(`calendar.${id}`)}
            </button>
          ))}
        </div>
      </header>
      <div className="actions">
        <select
          aria-label={t('status.account')}
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
        >
          <option value="">{t('calendar.allAccounts')}</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('tags.tags')}
          value={tagId}
          onChange={(event) => setTagId(event.target.value)}
        >
          <option value="">{t('calendar.allTags')}</option>
          {accountsData?.tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      </div>
      {error && <p role="alert">{error}</p>}
      {refused && (
        <SkippedList
          skipped={refused.skipped}
          {...(refused.single && {
            onUseSlot: ({ id }, slot) => void schedule([id], new Date(slot)),
          })}
        />
      )}
      <div className="calendar-body">
        {view === 'month' ? (
          <div className="month">
            {days.slice(0, 7).map((day) => (
              <div key={day.getDay()} className="muted month-head">
                {day.toLocaleDateString(i18n.language, { weekday: 'short' })}
              </div>
            ))}
            {days.map((day) => (
              <section
                key={day.toDateString()}
                className="month-day"
                data-day={`${day.getMonth() + 1}/${day.getDate()}`}
                data-outside={day.getMonth() !== date.getMonth() || undefined}
                data-today={day.toDateString() === today || undefined}
                onDragOver={allowDrop}
                onDrop={(event) => {
                  event.preventDefault();
                  const time = dragged?.time ?? new Date(2000, 0, 1, DRAFT_HOUR);
                  dropOn(moveToDay(time, day));
                }}
              >
                <span className="day-number">{day.getDate()}</span>
                {itemsOf(day).map((item) => (
                  <CalendarItem
                    key={item.id}
                    item={item}
                    account={accountOf(item.accountId)}
                    onDrag={setDragged}
                  />
                ))}
              </section>
            ))}
          </div>
        ) : (
          <div className="week" ref={weekRef}>
            <div className="week-hours">
              <div className="week-head" />
              {HOURS.map((hour) => (
                <div key={hour} className="muted" style={{ height: HOUR_PX }}>
                  {hour}:00
                </div>
              ))}
            </div>
            {days.map((day) => {
              const dayItems = itemsOf(day);
              const starts = dayItems.map((item) => {
                const time = new Date(item.time ?? '');
                return time.getHours() * 60 + time.getMinutes();
              });
              const places = layOutDay(starts, ITEM_MINUTES);
              return (
                <div key={day.toDateString()} className="week-day">
                  <div className="week-head" data-today={day.toDateString() === today || undefined}>
                    {dayTitle(day)}
                  </div>
                  <div
                    className="week-slots"
                    data-day={`${day.getMonth() + 1}/${day.getDate()}`}
                    style={{ height: 24 * HOUR_PX }}
                    onDragOver={allowDrop}
                    onDrop={(event) => {
                      event.preventDefault();
                      const top = event.currentTarget.getBoundingClientRect().top;
                      const quarter = Math.floor(((event.clientY - top) / HOUR_PX) * 4);
                      const minutes = Math.min(Math.max(quarter, 0), 24 * 4 - 1) * 15;
                      dropOn(moveToDay(new Date(2000, 0, 1, 0, minutes), day));
                    }}
                  >
                    {dayItems.map((item, index) => {
                      const { lane, lanes } = places[index] ?? { lane: 0, lanes: 1 };
                      return (
                        <CalendarItem
                          key={item.id}
                          item={item}
                          account={accountOf(item.accountId)}
                          onDrag={setDragged}
                          style={{
                            top: ((starts[index] ?? 0) / 60) * HOUR_PX,
                            height: (ITEM_MINUTES / 60) * HOUR_PX,
                            left: `${(lane / lanes) * 100}%`,
                            width: `${100 / lanes}%`,
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <aside className="calendar-drafts" aria-label={t('calendar.drafts')}>
          <h2>{t('calendar.drafts')}</h2>
          <p className="muted">
            {drafts.length === 0 ? t('calendar.noDrafts') : t('calendar.draftsHint')}
          </p>
          <ul>
            {drafts.map(({ post, targets }) => (
              <li key={post.id}>
                <Link
                  to={`/posts/${post.id}`}
                  className="draft-item"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    setDragged({ ids: targets.map(({ id }) => id), time: null });
                  }}
                  onDragEnd={() => setDragged(null)}
                >
                  {titleText(post) || t('posts.untitled')}
                  <span className="muted">
                    {targets.map(({ accountName }) => accountName).join(', ')}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
