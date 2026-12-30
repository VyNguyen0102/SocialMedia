import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IMAGE_COUNT_MAX,
  IMAGE_SHAPES,
  type GenerateImagesResult,
  type ImageShape,
} from '../../../shared/ai/images';
import type { MediaItem } from '../../../shared/media/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { MediaPromptFields, useMediaPrompt, useProviderChoice } from './MediaPromptFields';
import { failureText } from './text';

export function GenerateImagesDialog({
  postText,
  saveLabel,
  onSaved,
  onClose,
}: {
  postText: string;
  saveLabel: string;
  onSaved: (items: MediaItem[]) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [session] = useState(() => crypto.randomUUID());
  const state = useMediaPrompt('image', postText);
  const { providers, provider, setProviderId } = useProviderChoice('image');
  const [shape, setShape] = useState<ImageShape>('1:1');
  const [count, setCount] = useState(1);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [result, setResult] = useState<GenerateImagesResult | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      window.api.on('images:progress', (progress) => {
        if (progress.session === session) setDone(progress.done);
      }),
    [session],
  );
  useEffect(
    () => () => {
      void call('images:close', { session }).catch(() => undefined);
    },
    [session],
  );
  const close = (): void => {
    void call('images:close', { session });
    onClose();
  };
  const run = async (action: () => Promise<void>): Promise<void> => {
    setRunning(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(t, err));
    }
    setRunning(false);
  };
  const generate = (): Promise<void> =>
    run(async () => {
      if (!provider) return;
      setDone(0);
      setResult(null);
      setPicked([]);
      const input = { session, providerId: provider.id, prompt: state.prompt, shape, count };
      setResult(await call('images:generate', input));
    });
  const total = (result?.previews.length ?? 0) + (result?.failed ?? 0);
  const problem = result?.failure ? failureText(t, result.failure, provider?.baseUrl) : '';

  return (
    <Dialog title={t('images.title')} onClose={close}>
      <fieldset className="plain" disabled={running}>
        <MediaPromptFields
          state={state}
          providers={providers}
          provider={provider}
          onProvider={setProviderId}
        />
        <div className="field actions">
          <label>
            {t('images.shape')}{' '}
            <select value={shape} onChange={(event) => setShape(event.target.value as ImageShape)}>
              {IMAGE_SHAPES.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            {t('images.count')}{' '}
            <select value={count} onChange={(event) => setCount(Number(event.target.value))}>
              {Array.from({ length: IMAGE_COUNT_MAX }, (_, index) => (
                <option key={index}>{index + 1}</option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>
      {running && <p role="status">{t('images.running', { done, count })}</p>}
      {error && <p role="alert">{error}</p>}
      {problem !== '' && (
        <p role="alert">
          {result?.previews.length === 0
            ? problem
            : t('images.partly', { failed: result?.failed, total, message: problem })}
        </p>
      )}
      {result && result.previews.length > 0 && (
        <ul className="media-grid generated">
          {result.previews.map((url, index) => (
            <li key={index}>
              <button
                type="button"
                aria-label={t('images.pick', { number: index + 1 })}
                aria-pressed={picked.includes(index)}
                onClick={() =>
                  setPicked(
                    picked.includes(index)
                      ? picked.filter((other) => other !== index)
                      : [...picked, index],
                  )
                }
              >
                <img src={url} alt="" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={close}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="button"
          disabled={running || !provider || state.prompt.trim() === ''}
          onClick={() => void generate()}
        >
          {result ? t('images.again') : t('images.start')}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={running || picked.length === 0}
          onClick={() =>
            void run(async () => onSaved(await call('images:save', { session, indexes: picked })))
          }
        >
          {saveLabel}
        </button>
      </div>
    </Dialog>
  );
}
