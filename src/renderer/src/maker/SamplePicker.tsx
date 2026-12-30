import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PLATFORM_NAMES } from '../../../shared/accounts/types';
import type { Reasons, Suggestion } from '../../../shared/maker/rank';
import { WRITE_LIMITS } from '../../../shared/maker/write';
import { labelText } from '../../../shared/samples/label-text';
import { matchesSample, NO_SAMPLE_FILTER } from '../../../shared/samples/rules';
import type { Sample } from '../../../shared/samples/types';

const FOUND_MAX = 10;

function useReasonText(): (sample: Sample, reasons: Reasons) => string {
  const { t } = useTranslation();
  return ({ analysis, platform }, reasons) => {
    const { labels, words } = reasons;
    return [
      ...labels.map((name) => labelText(t, name, analysis.labels[name] ?? null)),
      ...(words.length > 0
        ? [t('maker.samples.reason.words', { words: words.map((word) => `“${word}”`).join(', ') })]
        : []),
      ...(reasons.win ? [t('maker.samples.reason.win')] : []),
      ...(reasons.recent ? [t('maker.samples.reason.recent')] : []),
      ...(reasons.unused ? [t('maker.samples.reason.unused')] : []),
      ...(reasons.samePlatform
        ? [t('maker.samples.reason.platform', { platform: PLATFORM_NAMES[platform] })]
        : []),
    ].join(' · ');
  };
}

/** The suggestions are picked until the user changes something. */
export function SamplePicker({
  samples,
  suggestions,
  picked,
  onPick,
}: {
  samples: Sample[];
  suggestions: Suggestion[];
  picked: Sample[];
  onPick: (ids: string[]) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const reasonText = useReasonText();
  const [query, setQuery] = useState('');
  if (samples.length === 0) {
    return (
      <p className="muted">
        {t('maker.samples.none')} <Link to="/posts/samples">{t('maker.samples.open')}</Link>
      </p>
    );
  }

  const ids = picked.map(({ id }) => id);
  const full = ids.length >= WRITE_LIMITS.samples;
  const others = picked.filter(({ id }) => suggestions.every(({ sample }) => sample.id !== id));
  const shown = new Set([...suggestions.map(({ sample }) => sample.id), ...ids]);
  const found =
    query.trim() === ''
      ? []
      : samples
          .filter((sample) => !shown.has(sample.id))
          .filter((sample) => matchesSample(sample, { ...NO_SAMPLE_FILTER, query }, null))
          .slice(0, FOUND_MAX);
  const item = (sample: Sample, reason: string): React.JSX.Element => {
    const checked = ids.includes(sample.id);
    return (
      <li key={sample.id}>
        <label className="check maker-sample">
          <input
            type="checkbox"
            checked={checked}
            disabled={!checked && full}
            onChange={() =>
              onPick(checked ? ids.filter((id) => id !== sample.id) : [...ids, sample.id])
            }
          />
          <span>
            <span className="sample-text">{sample.text}</span>
            {reason !== '' && <small className="muted">{reason}</small>}
          </span>
        </label>
      </li>
    );
  };

  return (
    <>
      <p className="muted">{t('maker.samples.hint', { count: WRITE_LIMITS.samples })}</p>
      <ul className="maker-samples" aria-label={t('maker.samples.suggested')}>
        {suggestions.map(({ sample, reasons }) => item(sample, reasonText(sample, reasons)))}
        {others.map((sample) => item(sample, t('maker.samples.own')))}
      </ul>
      <input
        type="search"
        aria-label={t('maker.samples.search')}
        placeholder={t('maker.samples.search')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {query.trim() !== '' && (
        <ul className="maker-samples" aria-label={t('maker.samples.found')}>
          {found.map((sample) => item(sample, ''))}
          {found.length === 0 && <li className="muted">{t('maker.samples.nothing')}</li>}
        </ul>
      )}
    </>
  );
}
