import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AI_TYPES,
  aiType,
  keepsKey,
  TIMEOUT_SEC,
  validateProvider,
  type AiField,
} from '../../../shared/ai/providers';
import type {
  AiKind,
  AiProvider,
  AiProviderInput,
  AiProviderOptions,
  AiTestResult,
} from '../../../shared/ai/types';
import { failureText } from '../ai/text';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

interface ProviderDialogProps {
  kind: AiKind;
  /** Null adds a provider. */
  provider: AiProvider | null;
  others: AiProvider[];
  onClose: () => void;
}

export function ProviderDialog({
  kind,
  provider,
  others,
  onClose,
}: ProviderDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [type, setType] = useState(provider?.type ?? AI_TYPES[kind][0]?.type ?? '');
  const info = aiType(kind, type);
  const [name, setName] = useState(provider?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? info?.baseUrl ?? '');
  const [model, setModel] = useState(provider?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [options, setOptions] = useState<AiProviderOptions>(
    provider?.options ?? (kind === 'llm' ? { timeoutSec: TIMEOUT_SEC.default } : {}),
  );
  const [tried, setTried] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<AiTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const input: AiProviderInput = {
    ...(provider && { id: provider.id }),
    ...{ kind, type, name, baseUrl, model, options, apiKey },
  };
  const savedKey = provider && keepsKey(provider, input) ? provider.maskedKey : null;
  const errors = validateProvider(input, {
    takenNames: others.map((other) => other.name),
    hasKey: savedKey !== null,
  });
  const problem = (field: AiField): React.JSX.Element | null => {
    const code = tried ? errors[field] : undefined;
    // The text about workflows shows the placeholder itself.
    return code ? <p role="alert">{t(`ai.field.${code}`, { prompt: '{{prompt}}' })}</p> : null;
  };

  const save = async (): Promise<void> => {
    setTried(true);
    if (Object.keys(errors).length > 0) return;
    try {
      await call('ai:save', input);
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    }
  };
  const test = async (): Promise<void> => {
    setTesting(true);
    setResult(null);
    setError(null);
    try {
      setResult(await call('ai:test', input));
    } catch (err) {
      setError(errorText(t, err));
    }
    setTesting(false);
  };

  return (
    <Dialog title={provider ? t('settings.ai.editTitle') : t('settings.ai.add')} onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="field">
          <span>{t('settings.ai.type')}</span>
          <select
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setBaseUrl(aiType(kind, event.target.value)?.baseUrl ?? '');
            }}
          >
            {AI_TYPES[kind].map((item) => (
              <option key={item.type} value={item.type}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <label htmlFor="ai-name">{t('settings.ai.name')}</label>
          <input id="ai-name" value={name} onChange={(event) => setName(event.target.value)} />
          {problem('name')}
        </div>
        <div className="field">
          <label htmlFor="ai-url">{t('settings.ai.baseUrl')}</label>
          <input id="ai-url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
          {problem('baseUrl')}
        </div>
        {info?.modelHint !== null && (
          <div className="field">
            <label htmlFor="ai-model">{t('settings.ai.model')}</label>
            <input
              id="ai-model"
              value={model}
              placeholder={info?.modelHint}
              onChange={(event) => setModel(event.target.value)}
            />
            {problem('model')}
          </div>
        )}
        <div className="field">
          <label htmlFor="ai-key">
            {info?.keyRequired ? t('settings.ai.apiKey') : t('settings.ai.apiKeyOptional')}
          </label>
          <input
            id="ai-key"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
          {savedKey !== null && (
            <p className="muted">{t('settings.ai.keySaved', { masked: savedKey })}</p>
          )}
          {problem('apiKey')}
        </div>
        {kind === 'llm' && (
          <div className="field">
            <label htmlFor="ai-timeout">{t('settings.ai.timeoutSec')}</label>
            <input
              id="ai-timeout"
              type="number"
              value={options.timeoutSec ?? ''}
              onChange={(event) =>
                setOptions({ ...options, timeoutSec: Number(event.target.value) })
              }
            />
            {problem('timeoutSec')}
          </div>
        )}
        {info?.fields?.map((field) => (
          <div key={field} className="field">
            <label htmlFor={`ai-${field}`}>{t(`settings.ai.${field}`)}</label>
            <textarea
              id={`ai-${field}`}
              rows={field === 'workflow' ? 8 : 3}
              spellCheck={false}
              value={options[field] ?? ''}
              onChange={(event) => setOptions({ ...options, [field]: event.target.value })}
            />
            {field === 'workflow' && (
              <p className="muted">
                {t('settings.ai.workflowHint', {
                  prompt: '{{prompt}}',
                  width: '{{width}}',
                  height: '{{height}}',
                  seed: '{{seed}}',
                })}
              </p>
            )}
            {problem(field)}
          </div>
        ))}
        {type === 'fal' && <p className="muted">{t('settings.ai.falHint')}</p>}
        <div className="actions">
          <button type="button" className="button" disabled={testing} onClick={() => void test()}>
            {testing ? t('settings.ai.testing') : t('settings.ai.test')}
          </button>
        </div>
        {result?.ok && (
          <p role="status">
            {result.model === ''
              ? t('settings.ai.connectedPlain')
              : t('settings.ai.connected', { model: result.model })}
          </p>
        )}
        {result?.ok === false && <p role="alert">{failureText(t, result, baseUrl)}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="button primary">{t('common.save')}</button>
        </div>
      </form>
    </Dialog>
  );
}
