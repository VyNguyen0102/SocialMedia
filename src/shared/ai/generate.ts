import type { AiFailure } from './types';

export const GENERATE_LIMITS = { topic: 500, tone: 50, language: 30, count: 20 };

export interface GeneratePostsInput {
  templateId: string;
  topic: string;
  tone: string;
  language: string;
  count: number;
  accountIds: string[];
}

export type GeneratePostsResult =
  | { ok: true; created: number }
  /** raw: the last answer, if it could not be read. */
  | ({ ok: false; raw?: string } & AiFailure);

export type VariationResult =
  | { ok: true; text: string }
  | { ok: false; unchanged: true }
  | ({ ok: false; unchanged?: false } & AiFailure);

export function isGenerateInputValid({
  topic,
  tone,
  language,
  count,
}: GeneratePostsInput): boolean {
  const between = (text: string, min: number, max: number): boolean =>
    text.trim().length >= min && text.trim().length <= max;
  return (
    between(topic, 1, GENERATE_LIMITS.topic) &&
    between(tone, 0, GENERATE_LIMITS.tone) &&
    between(language, 1, GENERATE_LIMITS.language) &&
    Number.isInteger(count) &&
    count >= 1 &&
    count <= GENERATE_LIMITS.count
  );
}

/** Runs the task for every item, at most limit at the same time. */
export async function runLimited<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const work = async (): Promise<void> => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work));
}
