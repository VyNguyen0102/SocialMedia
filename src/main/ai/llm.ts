import { isHttpUrl, TIMEOUT_SEC } from '../../shared/ai/providers';
import type { AiTestResult } from '../../shared/ai/types';
import { AiError, jsonBody, request, toAiFailure, type AiFetch } from './http';
import type { AiProviderConfig } from './registry';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface GenerateRequest {
  prompt: string;
  system?: string;
  /** Messages after the prompt. */
  followUp?: ChatMessage[];
  /** Includes the tokens a model spends on thinking. */
  maxTokens?: number;
  /** Many current models only accept their own default, so leave it out if possible. */
  temperature?: number;
  json?: boolean;
  signal?: AbortSignal;
}

export interface GenerateResult {
  /** Never empty. */
  text: string;
  model: string;
  finishReason?: string;
}

interface Call {
  url: string;
  init: RequestInit;
  read(body: unknown): { text: string; model?: string; finishReason?: string; blocked?: string };
}

const JSON_ONLY = 'Respond with valid JSON only.';
const JSON_MODE = ['openai', 'openrouter', 'deepseek', 'groq'];
const GEMINI_BLOCKED = ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST'];
const CUT_OFF = ['max_tokens', 'length', 'MAX_TOKENS'];
const TEST_TIMEOUT_SEC = 30;

function buildCall(config: AiProviderConfig, input: GenerateRequest): Call {
  const { type, model, key } = config;
  const { prompt, system, followUp = [], maxTokens = 1024, temperature, json = false } = input;
  const base = config.baseUrl.replace(/\/+$/, '');
  const messages: ChatMessage[] = [{ role: 'user', text: prompt }, ...followUp];
  const withJson = json ? [system, JSON_ONLY].filter(Boolean).join('\n\n') : system;

  if (type === 'claude') {
    return {
      url: `${base}/messages`,
      init: jsonBody(
        { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' },
        {
          model,
          max_tokens: maxTokens,
          ...(withJson && { system: withJson }),
          messages: messages.map(({ role, text }) => ({ role, content: text })),
          ...(temperature !== undefined && { temperature }),
        },
      ),
      read(body) {
        const {
          content,
          model: used,
          stop_reason,
        } = body as {
          content: { type: string; text?: string }[];
          model?: string;
          stop_reason?: string;
        };
        return {
          text: content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join(''),
          ...(used && { model: used }),
          ...(stop_reason && { finishReason: stop_reason }),
          ...(stop_reason === 'refusal' && { blocked: 'refusal' }),
        };
      },
    };
  }

  if (type === 'gemini') {
    return {
      url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
      init: jsonBody(
        { 'x-goog-api-key': key ?? '' },
        {
          ...(system && { systemInstruction: { parts: [{ text: system }] } }),
          contents: messages.map(({ role, text }) => ({
            role: role === 'assistant' ? 'model' : 'user',
            parts: [{ text }],
          })),
          generationConfig: {
            maxOutputTokens: maxTokens,
            ...(temperature !== undefined && { temperature }),
            ...(json && { responseMimeType: 'application/json' }),
          },
        },
      ),
      read(body) {
        const { candidates, promptFeedback, modelVersion } = body as {
          candidates?: {
            content?: { parts?: { text?: string; thought?: boolean }[] };
            finishReason?: string;
          }[];
          promptFeedback?: { blockReason?: string };
          modelVersion?: string;
        };
        const first = candidates?.[0];
        const reason = first?.finishReason;
        const blocked =
          promptFeedback?.blockReason ??
          (reason && GEMINI_BLOCKED.includes(reason) ? reason : undefined);
        return {
          text: (first?.content?.parts ?? [])
            .map((part) => (part.thought ? '' : (part.text ?? '')))
            .join(''),
          ...(modelVersion && { model: modelVersion }),
          ...(reason && { finishReason: reason }),
          ...(blocked && { blocked }),
        };
      },
    };
  }

  const jsonMode = json && JSON_MODE.includes(type);
  const systemText = jsonMode ? system : withJson;
  return {
    url: `${base}/chat/completions`,
    init: jsonBody(key ? { Authorization: `Bearer ${key}` } : {}, {
      model,
      messages: [
        ...(systemText ? [{ role: 'system', content: systemText }] : []),
        ...messages.map(({ role, text }) => ({ role, content: text })),
      ],
      // OpenAI's own models reject the old name; the compatible servers know only that one.
      [type === 'openai' ? 'max_completion_tokens' : 'max_tokens']: maxTokens,
      ...(temperature !== undefined && { temperature }),
      ...(jsonMode && { response_format: { type: 'json_object' } }),
    }),
    read(body) {
      const { choices, model: used } = body as {
        choices: { message: { content?: string | null }; finish_reason?: string }[];
        model?: string;
      };
      const first = choices[0];
      return {
        text: first?.message.content ?? '',
        ...(used && { model: used }),
        ...(first?.finish_reason && { finishReason: first.finish_reason }),
      };
    },
  };
}

/** Sends one chat request to a text provider. Throws AiError. */
export async function generateText(
  fetch: AiFetch,
  config: AiProviderConfig,
  input: GenerateRequest,
  timeoutSec = config.options.timeoutSec ?? TIMEOUT_SEC.default,
): Promise<GenerateResult> {
  if (!isHttpUrl(config.baseUrl)) throw new AiError('invalid_config', 'Invalid base URL');
  const call = buildCall(config, input);
  const response = await request(fetch, call.url, {
    ...call.init,
    ...{ timeoutSec, key: config.key, cancel: input.signal },
  });
  const body = response.json();
  let answer: ReturnType<Call['read']>;
  try {
    answer = call.read(body);
  } catch {
    throw new AiError('bad_response', 'Unexpected response');
  }
  const { text, finishReason, blocked } = answer;
  const model = answer.model ?? config.model;
  if (text.trim() === '') {
    if (blocked) throw new AiError('blocked', blocked);
    const cutOff = finishReason !== undefined && CUT_OFF.includes(finishReason);
    throw new AiError('bad_response', 'Empty response', undefined, cutOff ? { model } : undefined);
  }
  return { text, model, ...(finishReason && { finishReason }) };
}

/** Sends a very short request, so a wrong model name fails too. */
export async function testText(fetch: AiFetch, config: AiProviderConfig): Promise<AiTestResult> {
  try {
    const input = { prompt: 'ping', maxTokens: 16 };
    const { model } = await generateText(fetch, config, input, TEST_TIMEOUT_SEC);
    return { ok: true, model };
  } catch (err) {
    // A model that thinks first can use up the 16 tokens; the connection works.
    if (err instanceof AiError && err.cutOff) return { ok: true, model: err.cutOff.model };
    return { ok: false, ...toAiFailure(err) };
  }
}
