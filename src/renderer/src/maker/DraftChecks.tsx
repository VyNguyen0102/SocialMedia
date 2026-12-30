import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkDraft, type Finding } from '../../../shared/maker/check';
import { PRODUCT_FIELDS, type ProductFacts } from '../../../shared/maker/product';
import { canReview, type ReviewProblem } from '../../../shared/maker/review';
import type { SamplePlatform } from '../../../shared/samples/types';
import { AiButton } from '../ai/AiButton';
import { failureText } from '../ai/text';
import { useProviders } from '../ai/useProviders';
import { call, errorText } from '../ipc';

const QUOTE_MAX = 120;
const SELF_CHECKS = ['facts', 'promises', 'voice', 'ownStory'] as const;

const quoted = (text: string): string => {
  const characters = [...text.replace(/\s+/g, ' ')];
  const cut = characters.length > QUOTE_MAX;
  return `“${cut ? `${characters.slice(0, QUOTE_MAX).join('')}…` : characters.join('')}”`;
};

/** Warnings about one draft. They never stop the user from saving it. */
export function DraftChecks({
  name,
  text,
  platform,
  samples,
  product,
  brief,
  cliches,
}: {
  /** Of the draft, for screen readers. */
  name: string;
  text: string;
  platform: SamplePlatform;
  samples: string[];
  product: ProductFacts;
  brief: string;
  cliches: string[];
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const withoutAi = useProviders('llm')?.length === 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An answer is about exactly this text and these facts.
  const [review, setReview] = useState<{ about: string; problems: ReviewProblem[] } | null>(null);
  if (text.trim() === '') return null;

  const facts = [...PRODUCT_FIELDS.map((field) => product[field]), brief].join('\n');
  const about = JSON.stringify([text, facts]);
  const findings = checkDraft({ text, platform, samples, facts, cliches });
  const describe = (finding: Finding): string => {
    switch (finding.kind) {
      case 'copied':
        return t('maker.check.copied', { text: finding.passages.map(quoted).join(', ') });
      case 'similar':
        return t('maker.check.similar', { percent: finding.percent });
      case 'cliche':
        return t('maker.check.cliche', { words: finding.words.map(quoted).join(', ') });
      case 'number':
        return t('maker.check.number', { numbers: finding.numbers.join(', ') });
      case 'longSentence':
        return t('maker.check.longSentence', {
          words: finding.words,
          text: quoted(finding.sentence),
        });
      case 'longParagraph':
        return t('maker.check.longParagraph', {
          lines: finding.lines,
          text: quoted(finding.paragraph),
        });
    }
  };
  const ask = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await call('maker:review', { text, product, brief });
      if (result.ok) setReview({ about, problems: result.problems });
      else setError(failureText(t, result));
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };
  const problems = review?.about === about ? review.problems : null;

  return (
    <div className="draft-checks" role="group" aria-label={t('maker.check.of', { name })}>
      {findings.length > 0 ? (
        <ul>
          {findings.map((finding) => (
            <li key={finding.kind} className="warning-text">
              {describe(finding)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t('maker.check.nothing')}</p>
      )}
      {withoutAi ? (
        <details>
          <summary>{t('maker.check.self.title')}</summary>
          <ul>
            {SELF_CHECKS.map((item) => (
              <li key={item}>
                <label className="check">
                  <input type="checkbox" /> {t(`maker.check.self.${item}`)}
                </label>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <AiButton
          kind="llm"
          disabled={busy || !canReview({ text, product, brief })}
          onClick={() => void ask()}
        >
          {t(busy ? 'maker.check.ai.running' : 'maker.check.ai.start')}
        </AiButton>
      )}
      {error && <p role="alert">{error}</p>}
      {problems?.length === 0 && <p role="status">{t('maker.check.ai.nothing')}</p>}
      {problems && problems.length > 0 && (
        <ul role="status">
          {problems.map(({ kind, quote, reason }, index) => (
            <li key={index} className="warning-text">
              <strong>{t(`maker.check.ai.${kind}`)}:</strong> {quote !== '' && `${quoted(quote)} `}
              {reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
