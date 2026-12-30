import type { AiFailure } from '../../shared/ai/types';
import { AiError, toAiFailure } from './http';
import type { GenerateRequest, GenerateResult } from './llm';

const MAX_TOKENS = 8192;

export type Generate = (request: GenerateRequest) => Promise<GenerateResult>;

/** Asks for JSON, and once more if read finds none in the answer. */
export async function askForJson<T>(
  generate: Generate,
  prompt: string,
  shape: 'array' | 'object',
  read: (answer: string) => T | null,
): Promise<{ ok: true; value: T } | ({ ok: false } & AiFailure)> {
  const request: GenerateRequest = { prompt, maxTokens: MAX_TOKENS };
  const correction = `Your previous reply had no valid JSON ${shape}. Reply with only the JSON ${shape} described above.`;
  try {
    const { text } = await generate(request);
    let value = read(text);
    if (value === null) {
      const followUp: GenerateRequest['followUp'] = [
        { role: 'assistant', text },
        { role: 'user', text: correction },
      ];
      value = read((await generate({ ...request, followUp })).text);
    }
    return value === null
      ? { ok: false, code: 'bad_response', detail: 'Nothing usable in the answer' }
      : { ok: true, value };
  } catch (err) {
    if (err instanceof AiError) return { ok: false, ...toAiFailure(err) };
    throw err;
  }
}
