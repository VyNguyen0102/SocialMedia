import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_RESULT_RULES,
  isResultRules,
  RESULT_RULE_LIMITS,
  type ResultRules,
} from '../../../shared/samples/result';
import { Dialog } from '../components/Dialog';
import { errorText } from '../ipc';

const FIELDS = ['winFactor', 'recentPosts', 'minPosts'] as const;
type Texts = Record<keyof ResultRules, string>;

const toTexts = (rules: ResultRules, language: string): Texts => ({
  winFactor: rules.winFactor.toLocaleString(language, { maximumFractionDigits: 10 }),
  recentPosts: String(rules.recentPosts),
  minPosts: String(rules.minPosts),
});
/** Vietnamese writes 2,5 for 2.5. */
const toNumber = (text: string): number =>
  text.trim() === '' ? NaN : Number(text.trim().replace(',', '.'));

export function ResultRulesDialog({
  rules,
  onSaved,
  onClose,
}: {
  rules: ResultRules;
  onSaved: (rules: ResultRules) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [texts, setTexts] = useState(() => toTexts(rules, i18n.language));
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    const next: ResultRules = {
      winFactor: toNumber(texts.winFactor),
      recentPosts: toNumber(texts.recentPosts),
      minPosts: toNumber(texts.minPosts),
    };
    if (!isResultRules(next)) return setError(t('samples.rules.invalid'));
    try {
      await window.api.settings.set('samples.resultRules', next);
      onSaved(next);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog title={t('samples.rules.title')} onClose={onClose}>
      <p className="muted">{t('samples.rules.hint')}</p>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {FIELDS.map((field) => (
          <label key={field} className="field">
            <span>{t(`samples.rules.${field}`, RESULT_RULE_LIMITS[field])}</span>
            <input
              inputMode="decimal"
              value={texts[field]}
              onChange={(event) => setTexts({ ...texts, [field]: event.target.value })}
            />
          </label>
        ))}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button
            type="button"
            className="button"
            onClick={() => setTexts(toTexts(DEFAULT_RESULT_RULES, i18n.language))}
          >
            {t('samples.rules.reset')}
          </button>
          <button type="button" className="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="button primary">
            {t('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
