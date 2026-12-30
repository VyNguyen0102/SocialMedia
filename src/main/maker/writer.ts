import { parsePosts } from '../../shared/ai/posts';
import {
  buildReviewPrompt,
  canReview,
  parseReview,
  type ReviewInput,
  type ReviewResult,
} from '../../shared/maker/review';
import {
  buildWritePrompt,
  canWrite,
  type WriteInput,
  type WriteResult,
} from '../../shared/maker/write';
import type { UiLanguage } from '../../shared/settings/schema';
import { askForJson, type Generate } from '../ai/ask';
import { CodedError } from '../ipc/result';

interface Deps {
  generate: Generate;
  getLanguage: () => UiLanguage;
}

/** Asks the default text provider for versions of a post. Saves nothing. */
export function createSampleWriter({
  generate,
  getLanguage,
}: Deps): (input: WriteInput) => Promise<WriteResult> {
  return async (input) => {
    if (!canWrite(input)) throw new CodedError('INVALID_PROMPT', 'Invalid input');
    const prompt = buildWritePrompt(input, getLanguage());
    const result = await askForJson(generate, prompt, 'array', (answer) => {
      const texts = parsePosts(answer, input.count).map(({ text }) => text);
      return texts.length > 0 ? texts : null;
    });
    return result.ok ? { ok: true, texts: result.value } : result;
  };
}

/** Asks the default text provider for invented facts and risky promises in a draft. */
export function createDraftReviewer({
  generate,
  getLanguage,
}: Deps): (input: ReviewInput) => Promise<ReviewResult> {
  return async (input) => {
    if (!canReview(input)) throw new CodedError('INVALID_PROMPT', 'Invalid input');
    const prompt = buildReviewPrompt(input, getLanguage());
    const result = await askForJson(generate, prompt, 'object', (answer) =>
      parseReview(answer, input.text),
    );
    return result.ok ? { ok: true, problems: result.value } : result;
  };
}
