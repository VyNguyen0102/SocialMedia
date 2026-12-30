import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { VIDEO_OPTIONS, type CreateJobInput, type VideoAspect } from '../../../shared/ai/videos';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { MediaPromptFields, useMediaPrompt, useProviderChoice } from './MediaPromptFields';

export function GenerateVideoDialog({
  postText,
  target,
  onStarted,
  onClose,
}: {
  postText: string;
  target: CreateJobInput['target'];
  onStarted: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const state = useMediaPrompt('video', postText);
  const { providers, provider, setProviderId } = useProviderChoice('video');
  const [aspect, setAspect] = useState<VideoAspect>('16:9');
  const [duration, setDuration] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { aspects, durations } = VIDEO_OPTIONS[provider?.type ?? ''] ?? {
    ...{ aspects: [], durations: [] },
  };
  // A choice the new provider does not offer falls back to its first one.
  const params = {
    aspect: aspects.includes(aspect) ? aspect : (aspects[0] ?? '16:9'),
    duration: durations.includes(duration) ? duration : (durations[0] ?? null),
  };

  const start = async (): Promise<void> => {
    if (!provider) return;
    setStarting(true);
    try {
      await call('jobs:create', { providerId: provider.id, prompt: state.prompt, params, target });
      onStarted();
    } catch (err) {
      setError(errorText(t, err));
      setStarting(false);
    }
  };

  return (
    <Dialog title={t('videos.title')} onClose={onClose}>
      <MediaPromptFields
        state={state}
        providers={providers}
        provider={provider}
        onProvider={setProviderId}
      />
      <div className="field actions">
        <label>
          {t('images.shape')}{' '}
          <select
            value={params.aspect}
            onChange={(event) => setAspect(event.target.value as VideoAspect)}
          >
            {aspects.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          {t('videos.duration')}{' '}
          <select
            value={params.duration ?? ''}
            onChange={(event) =>
              setDuration(event.target.value === '' ? null : Number(event.target.value))
            }
          >
            {durations.map((value) => (
              <option key={value} value={value ?? ''}>
                {value === null ? t('videos.modelDefault') : t('videos.seconds', { value })}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted">{t('videos.hint')}</p>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={starting || !provider || state.prompt.trim() === ''}
          onClick={() => void start()}
        >
          {t('videos.start')}
        </button>
      </div>
    </Dialog>
  );
}
