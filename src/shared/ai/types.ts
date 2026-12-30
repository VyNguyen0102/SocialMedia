export const AI_KINDS = ['llm', 'image', 'video'] as const;
export type AiKind = (typeof AI_KINDS)[number];

export interface AiProviderOptions {
  /** Longest wait for an answer; text providers only. */
  timeoutSec?: number;
  /** JSON object merged into the request; Replicate and fal.ai only. */
  extraInput?: string;
  /** Workflow in API format; ComfyUI only. */
  workflow?: string;
}

export interface AiProviderInput {
  /** Missing for a new provider. */
  id?: string;
  kind: AiKind;
  type: string;
  name: string;
  baseUrl: string;
  model: string;
  options: AiProviderOptions;
  /** Empty keeps the stored key. */
  apiKey: string;
}

/** What the renderer knows about a provider. Never contains the key. */
export interface AiProvider extends Omit<AiProviderInput, 'apiKey' | 'id'> {
  id: string;
  isDefault: boolean;
  hasKey: boolean;
  /** Null without a readable key. */
  maskedKey: string | null;
}

export type AiErrorCode =
  | 'invalid_config'
  | 'network'
  | 'timeout'
  | 'auth'
  | 'not_found'
  | 'rate_limited'
  | 'http'
  | 'bad_response'
  | 'blocked'
  | 'canceled'
  | 'failed';

/** Everything the window needs to describe a failed request in its language. */
export interface AiFailure {
  code: AiErrorCode;
  status?: number;
  /** The provider's own words, or the number of seconds of a timeout. */
  detail: string;
}

export type AiTestResult = { ok: true; model: string } | ({ ok: false } & AiFailure);
