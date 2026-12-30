import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { runLimited } from '../../../shared/ai/generate';
import { isAnalyzed } from '../../../shared/samples/analysis';
import type { Sample } from '../../../shared/samples/types';
import { AiButton } from '../ai/AiButton';
import { failureText } from '../ai/text';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

const AT_ONCE = 2;

/** Analyzes many posts with the default provider and saves what passed the checks. */
export function AnalyzeDialog({
  samples,
  onClose,
}: {
  samples: Sample[];
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  // The list behind the dialog gets shorter while the posts are saved.
  const [todo] = useState(samples);
  const [state, setState] = useState<'ready' | 'running' | 'done'>('ready');
  const [counts, setCounts] = useState({ saved: 0, partly: 0, failed: 0 });
  const [error, setError] = useState<string | null>(null);
  const stopped = useRef(false);
  useEffect(() => {
    stopped.current = false;
    return () => {
      stopped.current = true;
    };
  }, []);

  const add = (name: keyof typeof counts): void =>
    setCounts((old) => ({ ...old, [name]: old[name] + 1 }));
  const stopWith = (message: string): void => {
    stopped.current = true;
    setError(message);
  };
  const analyze = async ({ id, text, platform }: Sample): Promise<void> => {
    if (stopped.current) return;
    try {
      const result = await call('samples:analyze', { text, platform });
      if (!result.ok) {
        // Another post may work after an unreadable answer, but not without a connection.
        if (['bad_response', 'blocked'].includes(result.code)) return add('failed');
        return stopWith(failureText(t, result));
      }
      if (!isAnalyzed(result.analysis)) return add('failed');
      await call('samples:saveAnalysis', { id, analysis: result.analysis });
      add('saved');
      if (result.issues.length > 0) add('partly');
    } catch (err) {
      stopWith(errorText(t, err));
    }
  };
  const start = async (): Promise<void> => {
    setState('running');
    await runLimited(todo, AT_ONCE, analyze);
    setState('done');
  };

  const { saved, partly, failed } = counts;
  return (
    <Dialog title={t('samples.analysis.many.title')} onClose={onClose}>
      {state === 'ready' && (
        <>
          <p>{t('samples.analysis.many.hint', { count: todo.length })}</p>
          <p className="muted">{t('samples.analysis.many.noAi')}</p>
        </>
      )}
      {state === 'running' && (
        <p role="status">
          {t('samples.analysis.many.progress', { done: saved + failed, total: todo.length })}
        </p>
      )}
      {state === 'done' && (
        <div role="status">
          <p>{t('samples.analysis.many.saved', { count: saved })}</p>
          {partly > 0 && <p>{t('samples.analysis.many.partly', { count: partly })}</p>}
          {failed > 0 && <p>{t('samples.analysis.many.failed', { count: failed })}</p>}
        </div>
      )}
      {error && <p role="alert">{t('samples.analysis.many.stopped', { error })}</p>}
      <div className="dialog-actions">
        {state === 'ready' && (
          <AiButton kind="llm" onClick={() => void start()}>
            {t('samples.analysis.many.start')}
          </AiButton>
        )}
        <button className="button" onClick={onClose}>
          {t(
            state === 'running'
              ? 'samples.analysis.many.stop'
              : state === 'done'
                ? 'common.close'
                : 'common.cancel',
          )}
        </button>
      </div>
    </Dialog>
  );
}
