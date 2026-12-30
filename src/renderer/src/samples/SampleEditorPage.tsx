import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PLATFORM_NAMES } from '../../../shared/accounts/types';
import { thumbUrl, type MediaItem } from '../../../shared/media/types';
import {
  cleanTags,
  distinct,
  localDay,
  parseMetric,
  SAMPLE_LIMITS,
  sampleProblems,
} from '../../../shared/samples/rules';
import {
  METRICS,
  SAMPLE_PLATFORMS,
  SAMPLE_RESULTS,
  type Metric,
  type MetricValues,
  type PublishedPost,
  type Sample,
  type SampleImage,
  type SampleInput,
} from '../../../shared/samples/types';
import { cleanAnalysis, NO_ANALYSIS } from '../../../shared/samples/analysis';
import { call, errorText } from '../ipc';
import { useMedia } from '../media/useMedia';
import { MediaPickerDialog } from '../posts/MediaPickerDialog';
import { useLiveData } from '../useLiveData';
import { AnalysisFields } from './AnalysisFields';

function SampleForm({
  sample,
  post,
  samples,
}: {
  sample: Sample | null;
  /** Fills in a new sample. */
  post: PublishedPost | null;
  samples: Sample[];
}): React.JSX.Element {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const library = useMedia() ?? [];
  const start = sample ?? post;
  const [fields, setFields] = useState({
    platform: start?.platform ?? SAMPLE_PLATFORMS[0],
    text: start?.text ?? '',
    channel: start?.channel ?? '',
    link: start?.link ?? '',
    publishedOn: start?.publishedOn ?? '',
    note: sample?.note ?? '',
    manualResult: sample?.manualResult ?? null,
    tags: sample?.tags.join(', ') ?? '',
  });
  const [metrics, setMetrics] = useState(
    () =>
      Object.fromEntries(
        METRICS.map((metric) => [metric, String(sample?.metrics?.[metric] ?? '')]),
      ) as Record<Metric, string>,
  );
  const [analysis, setAnalysis] = useState(sample?.analysis ?? NO_ANALYSIS);
  const [images, setImages] = useState<SampleImage[]>(start?.images ?? []);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const change = (values: Partial<typeof fields>): void => {
    setFields({ ...fields, ...values });
    setDuplicateId(null);
  };
  const input: SampleInput = {
    ...fields,
    id: sample?.id ?? null,
    publishedOn: fields.publishedOn || null,
    tags: cleanTags(fields.tags.split(',')),
    imageIds: images.map(({ id }) => id),
    metrics: Object.fromEntries(
      METRICS.map((metric) => [metric, parseMetric(metrics[metric])]),
    ) as MetricValues,
    recordedOn: null,
    analysis: cleanAnalysis(analysis),
  };
  const problems = sampleProblems(input, localDay(new Date()));

  const save = async (merge: boolean): Promise<void> => {
    setSubmitted(true);
    setError(null);
    if (problems.length > 0) return;
    setBusy(true);
    try {
      const result = await call('samples:save', { input, merge });
      if (result.status === 'saved') return void navigate('/posts/samples');
      setDuplicateId(result.id);
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };
  const addImages = (items: MediaItem[]): void => {
    const added = items.filter(({ kind }) => kind === 'image');
    const known = new Set(images.map(({ id }) => id));
    setImages([
      ...images,
      ...added
        .filter(({ id }) => !known.has(id))
        .map(({ id, originalName, sha256 }) => ({ id, name: originalName, sha256 })),
    ]);
    setPicking(false);
  };

  return (
    <form
      className="post-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save(false);
      }}
    >
      <div className="field">
        <label htmlFor="sample-text">{t('samples.text')}</label>
        <textarea
          id="sample-text"
          rows={10}
          autoFocus={sample === null}
          value={fields.text}
          onChange={(event) => change({ text: event.target.value })}
        />
      </div>
      <label className="field">
        <span>{t('samples.platform')}</span>
        <select
          value={fields.platform}
          onChange={(event) => change({ platform: event.target.value as SampleInput['platform'] })}
        >
          {SAMPLE_PLATFORMS.map((platform) => (
            <option key={platform} value={platform}>
              {PLATFORM_NAMES[platform]}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">{t('samples.optional')}</p>
      <div className="sample-columns">
        <label className="field">
          <span>{t('samples.channel')}</span>
          <input
            list="sample-channels"
            maxLength={SAMPLE_LIMITS.channel}
            value={fields.channel}
            onChange={(event) => change({ channel: event.target.value })}
          />
        </label>
        <datalist id="sample-channels">
          {distinct(samples.map(({ channel }) => channel)).map((channel) => (
            <option key={channel} value={channel} />
          ))}
        </datalist>
        <label className="field">
          <span>{t('samples.publishedOn')}</span>
          <input
            type="date"
            max={localDay(new Date())}
            value={fields.publishedOn}
            onChange={(event) => change({ publishedOn: event.target.value })}
          />
        </label>
      </div>
      <label className="field">
        <span>{t('samples.link')}</span>
        <input
          type="url"
          value={fields.link}
          onChange={(event) => change({ link: event.target.value })}
        />
      </label>
      <fieldset className="field">
        <legend>{t('samples.metrics')}</legend>
        <div className="sample-metrics">
          {METRICS.map((metric) => (
            <label key={metric}>
              <span>{t(`samples.metric.${metric}`)}</span>
              <input
                inputMode="numeric"
                value={metrics[metric]}
                onChange={(event) => setMetrics({ ...metrics, [metric]: event.target.value })}
              />
            </label>
          ))}
        </div>
        <p className="muted">{t('samples.metricsHint')}</p>
      </fieldset>
      <label className="field">
        <span>{t('samples.result')}</span>
        <select
          value={fields.manualResult ?? ''}
          onChange={(event) =>
            change({
              manualResult: (event.target.value || null) as SampleInput['manualResult'],
            })
          }
        >
          <option value="">{t('samples.automatic')}</option>
          {SAMPLE_RESULTS.map((result) => (
            <option key={result} value={result}>
              {t(`samples.results.${result}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="field">
        <label htmlFor="sample-tags">{t('samples.tags')}</label>
        <input
          id="sample-tags"
          aria-describedby="sample-tags-hint"
          value={fields.tags}
          onChange={(event) => change({ tags: event.target.value })}
        />
        <small id="sample-tags-hint" className="muted">
          {t('samples.tagsHint')}
        </small>
      </div>
      <label className="field">
        <span>{t('samples.note')}</span>
        <textarea
          rows={3}
          maxLength={SAMPLE_LIMITS.note}
          value={fields.note}
          onChange={(event) => change({ note: event.target.value })}
        />
      </label>
      <div className="field">
        <span className="field-label">{t('samples.images')}</span>
        {images.length > 0 && (
          <ul className="post-media">
            {images.map((image) => (
              <li key={image.id}>
                <img src={thumbUrl(image.sha256)} alt={image.name} />
                <span className="actions">
                  <button
                    type="button"
                    className="link"
                    aria-label={t('tags.remove', { name: image.name })}
                    onClick={() => setImages(images.filter(({ id }) => id !== image.id))}
                  >
                    ×
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <button type="button" className="button" onClick={() => setPicking(true)}>
            {t('samples.addImages')}
          </button>
        </div>
      </div>
      <AnalysisFields
        {...{ text: fields.text, platform: fields.platform, analysis }}
        onChange={setAnalysis}
      />
      {submitted && problems.length > 0 && (
        <div role="alert">
          {problems.map((problem) => (
            <p key={problem}>{t(`samples.problem.${problem}`)}</p>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {duplicateId !== null && (
        <div role="alert">
          <p>{t('samples.duplicate')}</p>
          {sample === null && <p className="muted">{t('samples.duplicateHint')}</p>}
        </div>
      )}
      <div className="actions">
        {duplicateId !== null && sample === null ? (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => void save(true)}
          >
            {t('samples.merge')}
          </button>
        ) : (
          <button type="submit" className="button primary" disabled={busy}>
            {t('common.save')}
          </button>
        )}
        {duplicateId !== null && (
          <Link className="button" to={`/posts/samples/${duplicateId}`}>
            {t('samples.openSaved')}
          </Link>
        )}
        <Link className="button" to="/posts/samples">
          {t('common.cancel')}
        </Link>
      </div>
      {picking && (
        <MediaPickerDialog
          library={library.filter(
            (item) => item.kind === 'image' && images.every(({ id }) => id !== item.id),
          )}
          onPick={addImages}
          onClose={() => setPicking(false)}
        />
      )}
    </form>
  );
}

/** The route is /posts/samples/new or /posts/samples/<id>. */
export function SampleEditorPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { sampleId = 'new' } = useParams();
  const samples = useLiveData('samples:list', 'samples:changed');
  const isNew = sampleId === 'new';
  const targetId = useSearchParams()[0].get('post');
  const [post, setPost] = useState<PublishedPost | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (targetId === null) return;
    call('samples:fromPost', { targetId }).then(setPost, (err: unknown) =>
      setError(errorText(t, err)),
    );
  }, [targetId, t]);
  const ready = !isNew || targetId === null || post !== null;
  const sample = samples?.find(({ id }) => id === sampleId) ?? null;

  return (
    <>
      <Link to="/posts/samples">{t('samples.back')}</Link>
      <h1>{t(isNew ? 'samples.new' : 'samples.edit')}</h1>
      {isNew && post && <p className="muted">{t('samples.fromPost')}</p>}
      {error && <p role="alert">{error}</p>}
      {samples &&
        ready &&
        (isNew || sample ? (
          <SampleForm key={sampleId} sample={sample} post={post} samples={samples} />
        ) : (
          <p role="alert">{t('errors.NOT_FOUND')}</p>
        ))}
    </>
  );
}
