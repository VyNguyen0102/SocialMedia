import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { MAIN_LABELS } from '../../../shared/samples/analysis';
import { labelText } from '../../../shared/samples/label-text';
import { PATTERN_MIN_POSTS, winningPatterns } from '../../../shared/samples/patterns';
import type { Rating } from '../../../shared/samples/result';
import type { Sample } from '../../../shared/samples/types';
import { Dialog } from '../components/Dialog';

/** Which labels win most often in the library, and from how many posts that is known. */
export function PatternsDialog({
  samples,
  ratings,
  onClose,
}: {
  samples: Sample[];
  ratings: ReadonlyMap<string, Rating>;
  onClose: () => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { patterns, total } = winningPatterns(samples, ratings);
  const share = (wins: number, count: number): string =>
    (wins / count).toLocaleString(i18n.language, { style: 'percent', maximumFractionDigits: 0 });
  return (
    <Dialog title={t('samples.patterns.title')} onClose={onClose}>
      {patterns.length === 0 ? (
        <p>{t('samples.patterns.none', { min: PATTERN_MIN_POSTS })}</p>
      ) : (
        <>
          <p className="muted">
            {t('samples.patterns.hint', {
              ...{ wins: total.wins, count: total.count, min: PATTERN_MIN_POSTS },
              share: share(total.wins, total.count),
            })}
          </p>
          <table className="status-table">
            <thead>
              <tr>
                <th>{t('samples.patterns.labels')}</th>
                <th>{t('samples.patterns.wins')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {patterns.map(({ labels, wins, count }) => {
                const names = MAIN_LABELS.filter((name) => labels[name] !== undefined);
                return (
                  <tr key={JSON.stringify(labels)}>
                    <td>
                      {names.map((name) => labelText(t, name, labels[name] ?? null)).join(' + ')}
                    </td>
                    <td>
                      {share(wins, count)} ({t('samples.patterns.of', { wins, count })})
                    </td>
                    <td>
                      <Link
                        className="button"
                        to={`/posts/maker?${new URLSearchParams(labels).toString()}`}
                      >
                        {t('samples.patterns.use')}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </Dialog>
  );
}
