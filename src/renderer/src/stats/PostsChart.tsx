import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { sum, type ChartSeries } from '../../../shared/stats/stats';

/** The smallest round number at or above the highest bar; at most 4 steps. */
function scaleOf(highest: number): { max: number; ticks: number[] } {
  let step = 1;
  while (highest / step > 4) step = step * (String(step).startsWith('2') ? 2.5 : 2);
  const max = Math.ceil(highest / step) * step;
  return { max, ticks: Array.from({ length: max / step + 1 }, (_, index) => index * step) };
}

export function PostsChart({
  days,
  series,
  labelOf,
}: {
  days: string[];
  series: ChartSeries[];
  labelOf: (series: ChartSeries) => string;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [hovered, setHovered] = useState<number | null>(null);
  const totals = days.map((_, day) => sum(series.map(({ posted }) => posted[day] ?? 0)));
  const { max, ticks } = scaleOf(Math.max(...totals));
  // The day is a calendar day, not a moment.
  const dayText = (day: string, options: Intl.DateTimeFormatOptions): string =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(i18n.language, { ...options, timeZone: 'UTC' });
  const labelEvery = days.length > 10 ? 5 : 1;
  const color = ({ slot }: ChartSeries): string => `var(--series-${String(slot + 1)})`;

  return (
    <figure className="chart">
      <figcaption>{t('stats.chartTitle')}</figcaption>
      <div className="chart-plot">
        {ticks.map((tick) => (
          <div key={tick} className="chart-tick" style={{ bottom: `${(tick / max) * 100}%` }}>
            <span>{tick}</span>
          </div>
        ))}
        <div className="chart-days" onMouseLeave={() => setHovered(null)}>
          {days.map((day, index) => {
            const total = totals[index] ?? 0;
            const parts = series.filter(({ posted }) => (posted[index] ?? 0) > 0);
            const full = dayText(day, { weekday: 'short', day: 'numeric', month: 'numeric' });
            const values = parts.map((part) => `${labelOf(part)}: ${String(part.posted[index])}`);
            return (
              <div
                key={day}
                className="chart-day"
                data-day={day}
                role="img"
                tabIndex={0}
                aria-label={`${full}: ${[t('stats.total', { count: total }), ...values].join(', ')}`}
                onMouseEnter={() => setHovered(index)}
                onFocus={() => setHovered(index)}
                onBlur={() => setHovered(null)}
              >
                <div className="chart-bar" style={{ height: `${(total / max) * 100}%` }}>
                  {days.length <= 10 && total > 0 && <span className="chart-total">{total}</span>}
                  {parts.map((part) => (
                    <i
                      key={part.account?.key ?? ''}
                      style={{ flexGrow: part.posted[index], background: color(part) }}
                    />
                  ))}
                </div>
                {index % labelEvery === (days.length - 1) % labelEvery && (
                  <span className="chart-label">
                    {dayText(day, { day: 'numeric', month: 'numeric' })}
                  </span>
                )}
                {hovered === index && (
                  <div className="chart-tip" data-side={index < days.length / 2 ? 'left' : 'right'}>
                    <strong>{full}</strong>
                    {parts.map((part) => (
                      <div key={part.account?.key ?? ''}>
                        <i style={{ background: color(part) }} />
                        <b>{part.posted[index]}</b> {labelOf(part)}
                      </div>
                    ))}
                    <div className="muted">{t('stats.total', { count: total })}</div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <ul className="chart-legend">
        {series.map((entry) => (
          <li key={entry.account?.key ?? ''}>
            <i style={{ background: color(entry) }} />
            {labelOf(entry)}
          </li>
        ))}
      </ul>
    </figure>
  );
}
