import type { AiKind, AiProviderInput } from './types';

export interface AiTypeInfo {
  type: string;
  label: string;
  baseUrl: string;
  keyRequired: boolean;
  /** Example shown in the empty model field; null if the type has no model. */
  modelHint: string | null;
  fields?: ('extraInput' | 'workflow')[];
}

const REPLICATE = 'https://api.replicate.com';
const FAL = 'https://queue.fal.run';

const llm = (
  type: string,
  label: string,
  baseUrl: string,
  keyRequired: boolean,
  modelHint = '',
): AiTypeInfo => ({ type, label, baseUrl, keyRequired, modelHint });

/** Provider types in the order of the form. Base URLs include the version path for text. */
export const AI_TYPES: Record<AiKind, AiTypeInfo[]> = {
  llm: [
    llm('claude', 'Claude', 'https://api.anthropic.com/v1', true, 'claude-sonnet-5-6'),
    llm('openai', 'OpenAI', 'https://api.openai.com/v1', true),
    llm('gemini', 'Gemini', 'https://generativelanguage.googleapis.com/v1beta', true),
    llm('openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', true),
    llm('deepseek', 'DeepSeek', 'https://api.deepseek.com/v1', true),
    llm('groq', 'Groq', 'https://api.groq.com/openai/v1', true),
    llm('ollama', 'Ollama', 'http://localhost:11434/v1', false),
    llm('lmstudio', 'LM Studio', 'http://localhost:1234/v1', false),
    llm('custom', 'Custom', '', false),
  ],
  image: [
    {
      type: 'openai',
      label: 'OpenAI Images',
      baseUrl: 'https://api.openai.com',
      keyRequired: true,
      modelHint: 'gpt-image-2.5-sunburst',
    },
    {
      type: 'stability',
      label: 'Stability AI',
      baseUrl: 'https://api.stability.ai',
      keyRequired: true,
      modelHint: 'core, ultra, sd3.5-large',
    },
    {
      type: 'replicate',
      label: 'Replicate',
      baseUrl: REPLICATE,
      keyRequired: true,
      modelHint: 'black-forest-labs/flux-schnell',
      fields: ['extraInput'],
    },
    {
      type: 'fal',
      label: 'fal.ai',
      baseUrl: FAL,
      keyRequired: true,
      modelHint: 'fal-ai/flux/dev',
      fields: ['extraInput'],
    },
    {
      type: 'comfyui',
      label: 'ComfyUI',
      baseUrl: 'http://127.0.0.1:8188',
      keyRequired: false,
      modelHint: null,
      fields: ['workflow'],
    },
  ],
  video: [
    {
      type: 'gemini',
      label: 'Google Gemini Omni',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      keyRequired: true,
      modelHint: 'gemini-omni-1.2-flash',
    },
    {
      type: 'replicate',
      label: 'Replicate',
      baseUrl: REPLICATE,
      keyRequired: true,
      modelHint: 'owner/name',
      fields: ['extraInput'],
    },
    {
      type: 'fal',
      label: 'fal.ai',
      baseUrl: FAL,
      keyRequired: true,
      modelHint: 'fal-ai/...',
      fields: ['extraInput'],
    },
  ],
};

export const TIMEOUT_SEC = { default: 120, min: 10, max: 600 };

export function aiType(kind: AiKind, type: string): AiTypeInfo | undefined {
  return AI_TYPES[kind].find((info) => info.type === type);
}

export type AiField =
  'name' | 'model' | 'baseUrl' | 'apiKey' | 'timeoutSec' | 'extraInput' | 'workflow';
export type AiFieldError =
  | 'nameRequired'
  | 'nameTaken'
  | 'modelRequired'
  | 'badUrl'
  | 'keyRequired'
  | 'badTimeout'
  | 'badExtraInput'
  | 'workflowNotJson'
  | 'workflowNotApi'
  | 'workflowNoPrompt';

export function isHttpUrl(value: string): boolean {
  try {
    return /^https?:\/\/[^/]/i.test(value) && Boolean(new URL(value).host);
  } catch {
    return false;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object in a JSON text, or null. */
export function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** Checks that a ComfyUI workflow is in API format and has a place for the prompt. */
export function workflowError(text: string): AiFieldError | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'workflowNotJson';
  }
  const nodes = isObject(value) ? Object.values(value) : [];
  const isApi = nodes.every(
    (node) => isObject(node) && typeof node['class_type'] === 'string' && isObject(node['inputs']),
  );
  if (nodes.length === 0 || !isApi) return 'workflowNotApi';
  return text.includes('{{prompt}}') ? null : 'workflowNoPrompt';
}

/** The same rules for the form and for saving. An empty result means valid. */
/** Whether a saved key may be used with changed values: it must not reach another server. */
export function keepsKey(
  saved: Pick<AiProviderInput, 'kind' | 'type' | 'baseUrl'>,
  input: Pick<AiProviderInput, 'kind' | 'type' | 'baseUrl'>,
): boolean {
  const [from, to] = [saved.baseUrl.trim(), input.baseUrl.trim()];
  return (
    saved.kind === input.kind &&
    saved.type === input.type &&
    isHttpUrl(from) &&
    isHttpUrl(to) &&
    new URL(from).origin === new URL(to).origin
  );
}

export function validateProvider(
  input: AiProviderInput,
  { takenNames, hasKey }: { takenNames: string[]; hasKey: boolean },
): Partial<Record<AiField, AiFieldError>> {
  const info = aiType(input.kind, input.type);
  const errors: Partial<Record<AiField, AiFieldError>> = {};
  const name = input.name.trim();
  if (name === '') errors.name = 'nameRequired';
  else if (takenNames.some((taken) => taken.toLowerCase() === name.toLowerCase())) {
    errors.name = 'nameTaken';
  }
  if (info?.modelHint !== null && input.model.trim() === '') errors.model = 'modelRequired';
  if (!isHttpUrl(input.baseUrl.trim())) errors.baseUrl = 'badUrl';
  if (info?.keyRequired && !hasKey && input.apiKey.trim() === '') errors.apiKey = 'keyRequired';
  if (input.kind === 'llm') {
    const seconds = input.options.timeoutSec ?? TIMEOUT_SEC.default;
    if (!(Number.isInteger(seconds) && seconds >= TIMEOUT_SEC.min && seconds <= TIMEOUT_SEC.max)) {
      errors.timeoutSec = 'badTimeout';
    }
  }
  const extra = input.options.extraInput?.trim() ?? '';
  if (info?.fields?.includes('extraInput') && extra !== '' && !parseObject(extra)) {
    errors.extraInput = 'badExtraInput';
  }
  if (info?.fields?.includes('workflow')) {
    const error = workflowError(input.options.workflow ?? '');
    if (error) errors.workflow = error;
  }
  return errors;
}
