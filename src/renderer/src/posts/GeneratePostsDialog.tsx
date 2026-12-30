import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GENERATE_LIMITS,
  isGenerateInputValid,
  type GeneratePostsInput,
  type GeneratePostsResult,
} from '../../../shared/ai/generate';
import { builtInPromptId } from '../../../shared/ai/prompts';
import { useAccounts } from '../accounts/useAccounts';
import { promptName } from '../ai/promptName';
import { failureText } from '../ai/text';
import { usePrompts } from '../ai/usePrompts';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

const TONES = ['friendly', 'professional', 'funny', 'inspirational', 'promotional'];
const RAW_LENGTH = 2000;

export function GeneratePostsDialog({
  onDone,
  onClose,
}: {
  onDone: (created: number, requested: number) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const vietnamese = i18n.language === 'vi';
  const templates = usePrompts()?.filter(({ kind }) => kind === 'post') ?? [];
  const accounts = useAccounts()?.accounts ?? [];
  const [input, setInput] = useState<GeneratePostsInput>({
    templateId: builtInPromptId('post', vietnamese ? 'vi' : 'en'),
    ...{ topic: '', tone: 'friendly', language: vietnamese ? 'Vietnamese' : 'English' },
    ...{ count: 5, accountIds: [] },
  });
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<Extract<GeneratePostsResult, { ok: false }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const change = (values: Partial<GeneratePostsInput>): void => setInput({ ...input, ...values });

  const generate = async (): Promise<void> => {
    setRunning(true);
    setFailure(null);
    setError(null);
    try {
      const result = await call('ai:writePosts', input);
      if (result.ok) return onDone(result.created, input.count);
      setFailure(result);
    } catch (err) {
      setError(errorText(t, err));
    }
    setRunning(false);
  };

  return (
    <Dialog title={t('generate.title')} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void generate();
        }}
      >
        <fieldset className="plain" disabled={running}>
          <label className="field">
            <span>{t('generate.topic')}</span>
            <textarea
              rows={2}
              maxLength={GENERATE_LIMITS.topic}
              value={input.topic}
              onChange={(event) => change({ topic: event.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('generate.template')}</span>
            <select
              value={input.templateId}
              onChange={(event) => change({ templateId: event.target.value })}
            >
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {promptName(t, template)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('generate.tone')}</span>
            <input
              list="tones"
              maxLength={GENERATE_LIMITS.tone}
              value={input.tone}
              onChange={(event) => change({ tone: event.target.value })}
            />
            <datalist id="tones">
              {TONES.map((tone) => (
                <option key={tone} value={tone} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>{t('generate.language')}</span>
            <input
              maxLength={GENERATE_LIMITS.language}
              value={input.language}
              onChange={(event) => change({ language: event.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('generate.count')}</span>
            <input
              type="number"
              min={1}
              max={GENERATE_LIMITS.count}
              value={input.count}
              onChange={(event) => change({ count: Number(event.target.value) })}
            />
          </label>
          {accounts.length > 0 && (
            <div className="field" role="group" aria-label={t('generate.accounts')}>
              <span className="field-label">{t('generate.accounts')}</span>
              <div className="page-picker">
                {accounts.map(({ id, name }) => (
                  <label key={id} className="check">
                    <input
                      type="checkbox"
                      checked={input.accountIds.includes(id)}
                      onChange={(event) =>
                        change({
                          accountIds: event.target.checked
                            ? [...input.accountIds, id]
                            : input.accountIds.filter((other) => other !== id),
                        })
                      }
                    />
                    {name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </fieldset>
        {running && <p role="status">{t('generate.running')}</p>}
        {error && <p role="alert">{error}</p>}
        {failure && (
          <p role="alert">
            {failure.raw === undefined ? failureText(t, failure) : t('generate.unreadable')}
          </p>
        )}
        {failure?.raw !== undefined && (
          <div className="field">
            <textarea
              readOnly
              rows={6}
              aria-label={t('generate.raw')}
              value={failure.raw.slice(0, RAW_LENGTH)}
            />
            <div>
              <button
                type="button"
                className="button"
                onClick={() => void navigator.clipboard.writeText(failure.raw ?? '')}
              >
                {t('generate.copyRaw')}
              </button>
            </div>
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="button primary" disabled={running || !isGenerateInputValid(input)}>
            {t('generate.start')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
