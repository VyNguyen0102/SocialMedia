import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BASIC_SKELETONS,
  LABELS,
  MAIN_LABELS,
  mergeAnalysis,
  MORE_LABELS,
  needsQuote,
  parseAnalysis,
  type Analysis,
  type AnalysisIssue,
  type CheckedAnalysis,
  type LabelName,
} from '../../../shared/samples/analysis';
import { buildAnalysisPrompt } from '../../../shared/samples/analysis-prompt';
import { describeLabel, labelHelp, labelText } from '../../../shared/samples/label-text';
import type { SamplePlatform } from '../../../shared/samples/types';
import { AiButton } from '../ai/AiButton';
import { failureText } from '../ai/text';
import { call, errorText } from '../ipc';

type Update = (change: (analysis: Analysis) => Analysis) => void;

function LabelField({
  name,
  analysis,
  onChange,
}: {
  name: LabelName;
  analysis: Analysis;
  onChange: Update;
}): React.JSX.Element {
  const { t } = useTranslation();
  const id = useId();
  const value = analysis.labels[name];
  const help = value === undefined ? '' : labelHelp(t, name, value);
  return (
    <div className="field">
      <label htmlFor={id}>{labelText(t, name, null)}</label>
      <select
        id={id}
        value={value ?? ''}
        onChange={(event) => {
          const next = event.target.value;
          onChange(({ labels, quotes, skeleton }) => ({
            labels: { ...labels, [name]: next || undefined },
            // The old quote was about the old value.
            quotes: { ...quotes, [name]: undefined },
            skeleton,
          }));
        }}
      >
        <option value="">{t('samples.analysis.notSet')}</option>
        {LABELS[name].map((option) => (
          <option key={option} value={option}>
            {labelText(t, name, option)}
          </option>
        ))}
      </select>
      {help !== '' && <small className="muted">{help}</small>}
      {needsQuote(name, value) && (
        <input
          aria-label={`${labelText(t, name, null)}: ${t('samples.analysis.quote')}`}
          placeholder={t('samples.analysis.quote')}
          title={t('samples.analysis.quoteHint')}
          value={analysis.quotes[name] ?? ''}
          onChange={(event) => {
            const quote = event.target.value;
            onChange((old) => ({ ...old, quotes: { ...old.quotes, [name]: quote || undefined } }));
          }}
        />
      )}
    </div>
  );
}

function Issues({ issues }: { issues: AnalysisIssue[] }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div role="alert">
      <p>{t('samples.analysis.issues')}</p>
      <ul>
        {issues.map(({ field, code, value }) => (
          <li key={field}>
            {field === 'skeleton' ? t('samples.analysis.skeleton') : labelText(t, field, null)}
            {': '}
            {t(`samples.analysis.issue.${code}`, { value })}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Filled in by hand, by the user's provider, or with the answer of any other chatbot. */
export function AnalysisFields({
  text,
  platform,
  analysis,
  onChange,
}: {
  text: string;
  platform: SamplePlatform;
  analysis: Analysis;
  onChange: Update;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const skeletonId = useId();
  const [answer, setAnswer] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<AnalysisIssue[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const empty = text.trim() === '';

  const fill = (checked: CheckedAnalysis): void => {
    onChange((old) => mergeAnalysis(old, checked.analysis));
    setIssues(checked.issues);
  };
  const reset = (): void => {
    setIssues(null);
    setError(null);
  };
  const analyze = async (): Promise<void> => {
    reset();
    setBusy(true);
    try {
      const result = await call('samples:analyze', { text, platform });
      if (result.ok) fill(result);
      else setError(failureText(t, result));
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };
  const read = (): void => {
    reset();
    const checked = parseAnalysis(answer, text);
    if (!checked) return setError(t('samples.analysis.chatbot.unreadable'));
    fill(checked);
    setAnswer('');
  };
  const copy = async (): Promise<void> => {
    const language = i18n.language === 'vi' ? 'vi' : 'en';
    await navigator.clipboard.writeText(
      buildAnalysisPrompt({ text, platform }, language, describeLabel(t)),
    );
    setCopied(true);
  };
  const basics = BASIC_SKELETONS.map((name) => ({ name, text: t(`samples.skeletons.${name}`) }));
  const basic = basics.find((item) => item.text === analysis.skeleton.trim());

  return (
    <fieldset className="field analysis">
      <legend>{t('samples.analysis.title')}</legend>
      <p className="muted">{t('samples.analysis.hint')}</p>
      <div className="actions">
        <AiButton kind="llm" disabled={busy || empty} onClick={() => void analyze()}>
          {t(busy ? 'samples.analysis.running' : 'samples.analysis.withAi')}
        </AiButton>
      </div>
      <details className="panel">
        <summary>{t('samples.analysis.chatbot.title')}</summary>
        <p className="muted">{t('samples.analysis.chatbot.hint')}</p>
        <div className="actions">
          <button
            type="button"
            className="button"
            disabled={empty}
            onClick={() => void copy().catch((err: unknown) => setError(errorText(t, err)))}
          >
            {t('samples.analysis.chatbot.copy')}
          </button>
          {copied && <span role="status">{t('samples.analysis.chatbot.copied')}</span>}
        </div>
        <label className="field">
          <span>{t('samples.analysis.chatbot.answer')}</span>
          <textarea rows={4} value={answer} onChange={(event) => setAnswer(event.target.value)} />
        </label>
        <button
          type="button"
          className="button"
          disabled={empty || answer.trim() === ''}
          onClick={read}
        >
          {t('samples.analysis.chatbot.read')}
        </button>
      </details>
      {error && <p role="alert">{error}</p>}
      {issues && <p role="status">{t('samples.analysis.filled')}</p>}
      {issues && issues.length > 0 && <Issues issues={issues} />}
      <div className="analysis-labels">
        {MAIN_LABELS.map((name) => (
          <LabelField key={name} {...{ name, analysis, onChange }} />
        ))}
      </div>
      <div className="field">
        <label htmlFor={skeletonId}>{t('samples.analysis.skeleton')}</label>
        <textarea
          id={skeletonId}
          rows={3}
          value={analysis.skeleton}
          placeholder={t('samples.analysis.skeletonHint')}
          onChange={(event) => {
            const skeleton = event.target.value;
            onChange((old) => ({ ...old, skeleton }));
          }}
        />
      </div>
      {/* Never replaces an outline the user wrote. */}
      {(basic !== undefined || analysis.skeleton.trim() === '') && (
        <label className="field">
          <span>{t('samples.analysis.basic')}</span>
          <select
            value={basic?.name ?? ''}
            onChange={(event) => {
              const name = event.target.value;
              const skeleton = basics.find((item) => item.name === name)?.text ?? '';
              onChange((old) => ({ ...old, skeleton }));
            }}
          >
            <option value="">{t('samples.analysis.notSet')}</option>
            {basics.map(({ name }) => (
              <option key={name} value={name}>
                {labelText(t, 'narrative_framework', name)}
              </option>
            ))}
          </select>
        </label>
      )}
      <details className="panel">
        <summary>{t('samples.analysis.more')}</summary>
        <div className="analysis-labels">
          {MORE_LABELS.map((name) => (
            <LabelField key={name} {...{ name, analysis, onChange }} />
          ))}
        </div>
      </details>
    </fieldset>
  );
}
