import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountRow } from '../../../shared/accounts/types';
import { runLimited } from '../../../shared/ai/generate';
import { AiButton } from '../ai/AiButton';
import { failureText } from '../ai/text';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

const PARALLEL = 3;

type Progress = Record<string, 'running' | { error: string }>;

/** Rewrites the text of a post for each account. */
export function VariationWriter({
  text,
  accounts,
  customized,
  onText,
}: {
  text: string;
  accounts: AccountRow[];
  /** Accounts that already have their own text. */
  customized: string[];
  onText: (accountId: string, text: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [progress, setProgress] = useState<Progress>({});
  const [confirming, setConfirming] = useState(false);
  const running = Object.values(progress).includes('running');
  const ready = text.trim() !== '' && accounts.length > 0;
  const replaced = accounts.filter(({ id }) => customized.includes(id));

  const write = async (accountId: string): Promise<void> => {
    let error: string | null = null;
    try {
      const result = await call('ai:writeVariation', { text, accountId });
      if (result.ok) onText(accountId, result.text);
      else error = result.unchanged ? t('variation.unchanged') : failureText(t, result);
    } catch (err) {
      error = errorText(t, err);
    }
    setProgress(({ [accountId]: _done, ...rest }) =>
      error === null ? rest : { ...rest, [accountId]: { error } },
    );
  };
  const start = (ids: string[]): void => {
    setConfirming(false);
    setProgress((before) => ({
      ...before,
      ...Object.fromEntries(ids.map((id) => [id, 'running' as const])),
    }));
    void runLimited(ids, PARALLEL, write);
  };
  const startAll = (): void => start(accounts.map(({ id }) => id));

  return (
    <div className="field">
      <div className="actions">
        <AiButton
          kind="llm"
          disabled={!ready || running}
          onClick={() => (replaced.length > 0 ? setConfirming(true) : startAll())}
        >
          {t('variation.generate')}
        </AiButton>
        {!ready && <span className="muted">{t('variation.needs')}</span>}
      </div>
      {accounts.map(({ id, name }) => {
        const state = progress[id];
        if (!state) return null;
        return state === 'running' ? (
          <p key={id} role="status" className="muted">
            {t('variation.running', { name })}
          </p>
        ) : (
          <p key={id} role="alert">
            {name}: {state.error}{' '}
            <button type="button" className="link" onClick={() => start([id])}>
              {t('variation.retry')}
            </button>
          </p>
        );
      })}
      {confirming && (
        <Dialog title={t('variation.generate')} onClose={() => setConfirming(false)}>
          <p>{t('variation.overwrite')}</p>
          <ul>
            {replaced.map(({ id, name }) => (
              <li key={id}>{name}</li>
            ))}
          </ul>
          <div className="dialog-actions">
            <button type="button" className="button" onClick={() => setConfirming(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="button primary" onClick={startAll}>
              {t('variation.confirm')}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
