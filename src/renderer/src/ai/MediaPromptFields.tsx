import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { builtInPromptId, mediaPrompt, POST_TEXT_IN_PROMPT_MAX } from '../../../shared/ai/prompts';
import type { AiKind, AiProvider } from '../../../shared/ai/types';
import { usePrompts } from './usePrompts';
import { useProviders } from './useProviders';

export interface MediaPromptState {
  prompt: string;
  setPrompt: (prompt: string) => void;
  style: string;
  setStyle: (style: string) => void;
  /** Whether the text of the post was too long for the prompt. */
  cut: boolean;
}

/** Prompt from the template. It follows the style until the user edits it. */
export function useMediaPrompt(kind: 'image' | 'video', postText: string): MediaPromptState {
  const { i18n } = useTranslation();
  const [style, setStyle] = useState('');
  const [edited, setEdited] = useState<string | null>(null);
  const id = builtInPromptId(kind, i18n.language === 'vi' ? 'vi' : 'en');
  const template = usePrompts()?.find((item) => item.id === id);
  const { prompt, cut } = template
    ? mediaPrompt(template.body, postText, style)
    : { prompt: '', cut: false };
  return { prompt: edited ?? prompt, setPrompt: setEdited, style, setStyle, cut };
}

/** The chosen provider, or the default one, or the first. */
export function useProviderChoice(kind: AiKind): {
  providers: AiProvider[];
  provider: AiProvider | undefined;
  setProviderId: (id: string) => void;
} {
  const [id, setProviderId] = useState('');
  const providers = useProviders(kind) ?? [];
  const provider =
    providers.find((item) => item.id === id) ??
    providers.find(({ isDefault }) => isDefault) ??
    providers[0];
  return { providers, provider, setProviderId };
}

export function MediaPromptFields({
  state,
  providers,
  provider,
  onProvider,
}: {
  state: MediaPromptState;
  providers: AiProvider[];
  provider: AiProvider | undefined;
  onProvider: (id: string) => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  return (
    <>
      <label className="field">
        <span>{t('images.prompt')}</span>
        <textarea
          rows={4}
          value={state.prompt}
          onChange={(event) => state.setPrompt(event.target.value)}
        />
      </label>
      {state.cut && (
        <p className="muted">
          {t('images.cut', { max: POST_TEXT_IN_PROMPT_MAX.toLocaleString(i18n.language) })}
        </p>
      )}
      <label className="field">
        <span>{t('images.style')}</span>
        <input value={state.style} onChange={(event) => state.setStyle(event.target.value)} />
      </label>
      <label className="field">
        <span>{t('images.provider')}</span>
        <select value={provider?.id ?? ''} onChange={(event) => onProvider(event.target.value)}>
          {providers.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
