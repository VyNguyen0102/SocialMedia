import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PLATFORM_NAMES } from '../../../shared/accounts/types';
import { thumbUrl } from '../../../shared/media/types';
import { isAnalyzed, LABELS, MAIN_LABELS } from '../../../shared/samples/analysis';
import { labelHelp, labelText } from '../../../shared/samples/label-text';
import {
  distinct,
  matchesSample,
  NO_SAMPLE_FILTER,
  type SampleFilter,
} from '../../../shared/samples/rules';
import { DEFAULT_RESULT_RULES, rateSamples, type Rating } from '../../../shared/samples/result';
import {
  METRICS,
  SAMPLE_PLATFORMS,
  SAMPLE_RESULTS,
  type Sample,
} from '../../../shared/samples/types';
import { call, errorText } from '../ipc';
import { PostsHeader } from '../posts/PostsHeader';
import { useLiveData } from '../useLiveData';
import { useSetting } from '../useSetting';
import { AnalyzeDialog } from './AnalyzeDialog';
import { DeleteSampleDialog } from './DeleteSampleDialog';
import { PatternsDialog } from './PatternsDialog';
import { ResultRulesDialog } from './ResultRulesDialog';

const PAGE_SIZE = 100;
const THUMBS_MAX = 3;

const formatDay = (day: string, language: string): string =>
  new Date(`${day}T00:00:00`).toLocaleDateString(language);

/** The result and how it was worked out. */
function RatingText({ rating }: { rating: Rating }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  return (
    <span className="sample-tags">
      <span className="badge" data-result={rating.result ?? 'unknown'}>
        {t(`samples.results.${rating.result ?? 'unknown'}`)}
      </span>
      <span className="muted">
        {rating.result === null
          ? t(`samples.reason.${rating.reason}`)
          : rating.manual
            ? t('samples.reason.manual')
            : t(`samples.reason.${rating.scope}`, {
                ratio: rating.ratio.toLocaleString(i18n.language, { maximumFractionDigits: 2 }),
                count: rating.count,
                measure: t(`samples.measure.${rating.measure}`),
              })}
      </span>
    </span>
  );
}

function SampleRow({
  sample,
  rating,
  onDelete,
  onError,
}: {
  sample: Sample;
  rating: Rating | undefined;
  onDelete: () => void;
  onError: (message: string | null) => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { id, favorite, metrics } = sample;
  const run = async (action: Promise<void>): Promise<void> => {
    onError(null);
    await action.catch((err: unknown) => onError(errorText(t, err)));
  };
  const source = [
    PLATFORM_NAMES[sample.platform],
    ...(sample.channel === '' ? [] : [sample.channel]),
    ...(sample.publishedOn === null ? [] : [formatDay(sample.publishedOn, i18n.language)]),
  ];
  const numbers = METRICS.flatMap((metric) => {
    const value = metrics?.[metric] ?? null;
    return value === null
      ? []
      : [`${t(`samples.metric.${metric}`)}: ${value.toLocaleString(i18n.language)}`];
  });

  return (
    <li className="post sample">
      <button
        type="button"
        className="favorite"
        aria-pressed={favorite}
        aria-label={t(favorite ? 'samples.removeFavorite' : 'samples.addFavorite')}
        title={t(favorite ? 'samples.removeFavorite' : 'samples.addFavorite')}
        onClick={() => void run(call('samples:setFavorite', { id, favorite: !favorite }))}
      >
        {favorite ? '★' : '☆'}
      </button>
      <div className="sample-body">
        <Link className="post-link" to={`/posts/samples/${id}`}>
          <span className="sample-text">{sample.text}</span>
        </Link>
        <span className="muted">{source.join(' · ')}</span>
        {sample.usedCount > 0 && (
          <span className="muted">{t('samples.used', { count: sample.usedCount })}</span>
        )}
        {metrics && (
          <span className="muted">
            {numbers.join(' · ')} (
            {t('samples.recordedOn', { day: formatDay(metrics.recordedOn, i18n.language) })})
          </span>
        )}
        {rating && <RatingText rating={rating} />}
        <span className="sample-tags">
          {MAIN_LABELS.map((name) => {
            const value = sample.analysis.labels[name];
            if (value === undefined) return null;
            const title = `${labelText(t, name, null)}: ${labelHelp(t, name, value)}`;
            return (
              <span key={name} className="badge" data-label={name} title={title}>
                {labelText(t, name, value)}
              </span>
            );
          })}
        </span>
        {sample.tags.length > 0 && (
          <span className="sample-tags">
            {sample.tags.map((tag) => (
              <span key={tag} className="badge">
                {tag}
              </span>
            ))}
          </span>
        )}
      </div>
      {sample.images.length > 0 && (
        <span className="post-thumbs">
          {sample.images.slice(0, THUMBS_MAX).map((image) => (
            <img key={image.id} src={thumbUrl(image.sha256)} alt={image.name} />
          ))}
          {sample.images.length > THUMBS_MAX && (
            <span className="muted">+{sample.images.length - THUMBS_MAX}</span>
          )}
        </span>
      )}
      <div className="actions">
        <Link className="button" to={`/posts/maker?sample=${id}`}>
          {t('samples.use')}
        </Link>
        {sample.link !== '' && (
          <button className="button" onClick={() => void run(call('samples:openLink', { id }))}>
            {t('samples.open')}
          </button>
        )}
        <button className="button" onClick={onDelete}>
          {t('common.delete')}
        </button>
      </div>
    </li>
  );
}

export function SamplesPage(): React.JSX.Element {
  const { t } = useTranslation();
  const samples = useLiveData('samples:list', 'samples:changed');
  const [filter, setFilter] = useState(NO_SAMPLE_FILTER);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [deleting, setDeleting] = useState<Sample | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rules, setRules] = useSetting('samples.resultRules', DEFAULT_RESULT_RULES);
  const [editingRules, setEditingRules] = useState(false);
  const [showingPatterns, setShowingPatterns] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const ratings = useMemo(() => rateSamples(samples ?? [], rules), [samples, rules]);

  const addButton = (
    <Link className="button primary" to="/posts/samples/new">
      {t('samples.new')}
    </Link>
  );
  const importButton = (
    <Link className="button" to="/posts/samples/import">
      {t('import.open')}
    </Link>
  );
  if (!samples) return <PostsHeader primary={addButton}>{importButton}</PostsHeader>;

  const channels = distinct(samples.map(({ channel }) => channel));
  const tags = distinct(samples.flatMap((sample) => sample.tags));
  // The last sample with a chosen page or tag may be gone.
  const active = {
    ...filter,
    channel: channels.includes(filter.channel) ? filter.channel : '',
    tag: tags.includes(filter.tag) ? filter.tag : '',
  };
  const visible = samples.filter((sample) =>
    matchesSample(sample, active, ratings.get(sample.id)?.result ?? null),
  );
  const todo = visible.filter(({ analysis }) => !isAnalyzed(analysis));
  const change = (values: Partial<SampleFilter>): void => {
    setFilter({ ...active, ...values });
    setLimit(PAGE_SIZE);
  };

  return (
    <>
      <PostsHeader primary={addButton}>{importButton}</PostsHeader>
      {error && <p role="alert">{error}</p>}
      {samples.length === 0 ? (
        <div className="empty">
          <h2>{t('samples.emptyTitle')}</h2>
          <p className="muted">{t('samples.emptyText')}</p>
        </div>
      ) : (
        <>
          <div className="toolbar sample-filters">
            <input
              type="search"
              aria-label={t('samples.search')}
              placeholder={t('samples.search')}
              value={active.query}
              onChange={(event) => change({ query: event.target.value })}
            />
            <select
              aria-label={t('samples.platform')}
              value={active.platform}
              onChange={(event) =>
                change({ platform: event.target.value as SampleFilter['platform'] })
              }
            >
              <option value="all">{t('samples.allPlatforms')}</option>
              {SAMPLE_PLATFORMS.map((platform) => (
                <option key={platform} value={platform}>
                  {PLATFORM_NAMES[platform]}
                </option>
              ))}
            </select>
            {channels.length > 0 && (
              <select
                aria-label={t('samples.channel')}
                value={active.channel}
                onChange={(event) => change({ channel: event.target.value })}
              >
                <option value="">{t('samples.allChannels')}</option>
                {channels.map((channel) => (
                  <option key={channel}>{channel}</option>
                ))}
              </select>
            )}
            <select
              aria-label={t('samples.result')}
              value={active.result}
              onChange={(event) => change({ result: event.target.value as SampleFilter['result'] })}
            >
              <option value="all">{t('samples.allResults')}</option>
              {([...SAMPLE_RESULTS, 'unknown'] as const).map((result) => (
                <option key={result} value={result}>
                  {t(`samples.results.${result}`)}
                </option>
              ))}
            </select>
            <select
              aria-label={t('samples.analysis.filter')}
              value={active.label}
              onChange={(event) => change({ label: event.target.value })}
            >
              <option value="">{t('samples.analysis.all')}</option>
              <option value="none">{t('samples.analysis.none')}</option>
              {MAIN_LABELS.map((name) => (
                <optgroup key={name} label={labelText(t, name, null)}>
                  {LABELS[name].map((value) => (
                    <option key={value} value={`${name}:${value}`}>
                      {labelText(t, name, value)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {tags.length > 0 && (
              <select
                aria-label={t('samples.tag')}
                value={active.tag}
                onChange={(event) => change({ tag: event.target.value })}
              >
                <option value="">{t('samples.allTags')}</option>
                {tags.map((tag) => (
                  <option key={tag}>{tag}</option>
                ))}
              </select>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={active.favoriteOnly}
                onChange={(event) => change({ favoriteOnly: event.target.checked })}
              />
              {t('samples.favoriteOnly')}
            </label>
            <button className="button" onClick={() => setEditingRules(true)}>
              {t('samples.rules.open')}
            </button>
            <button className="button" onClick={() => setShowingPatterns(true)}>
              {t('samples.patterns.open')}
            </button>
            {todo.length > 0 && (
              <button className="button" onClick={() => setAnalyzing(true)}>
                {t('samples.analysis.many.open', { count: todo.length })}
              </button>
            )}
          </div>
          <p className="muted">
            {visible.length > 0
              ? t('samples.count', { count: visible.length })
              : t('samples.noMatch')}
          </p>
          <ul className="post-list">
            {visible.slice(0, limit).map((sample) => (
              <SampleRow
                key={sample.id}
                sample={sample}
                rating={ratings.get(sample.id)}
                onDelete={() => setDeleting(sample)}
                onError={setError}
              />
            ))}
          </ul>
          {visible.length > limit && (
            <button className="button" onClick={() => setLimit(limit + PAGE_SIZE)}>
              {t('samples.showMore')}
            </button>
          )}
        </>
      )}
      {editingRules && (
        <ResultRulesDialog
          rules={rules}
          onSaved={(next) => {
            setRules(next);
            setEditingRules(false);
          }}
          onClose={() => setEditingRules(false)}
        />
      )}
      {showingPatterns && (
        <PatternsDialog
          samples={samples}
          ratings={ratings}
          onClose={() => setShowingPatterns(false)}
        />
      )}
      {analyzing && <AnalyzeDialog samples={todo} onClose={() => setAnalyzing(false)} />}
      {deleting && <DeleteSampleDialog sample={deleting} onClose={() => setDeleting(null)} />}
    </>
  );
}
