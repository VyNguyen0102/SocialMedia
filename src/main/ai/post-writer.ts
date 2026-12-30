import {
  isGenerateInputValid,
  type GeneratePostsInput,
  type GeneratePostsResult,
  type VariationResult,
} from '../../shared/ai/generate';
import { builtInPromptId, renderPrompt } from '../../shared/ai/prompts';
import type { Account } from '../../shared/accounts/types';
import { PLATFORM_NAMES } from '../../shared/accounts/types';
import { TEXT_MAX } from '../../shared/platforms/limits';
import { countCharacters, isWebLink } from '../../shared/posts/rules';
import type { UiLanguage } from '../../shared/settings/schema';
import { CodedError } from '../ipc/result';
import type { PostsService } from '../posts/service';
import { AiError, toAiFailure } from './http';
import type { GenerateRequest, GenerateResult } from './llm';
import type { PromptsRepository } from './prompts';

export interface PostWriterDeps {
  prompts: Pick<PromptsRepository, 'get'>;
  posts: Pick<PostsService, 'createDrafts'>;
  accounts: { get(id: string): Account };
  /** Asks the default text provider; throws NO_AI_PROVIDER without one. */
  generate: (request: GenerateRequest) => Promise<GenerateResult>;
  getLanguage: () => UiLanguage;
  warn?: (message: string) => void;
}

export interface PostWriter {
  writePosts(input: GeneratePostsInput): Promise<GeneratePostsResult>;
  writeVariation(baseText: string, accountId: string): Promise<VariationResult>;
}

interface PostIdea {
  text: string;
  link: string;
}

const MAX_TOKENS = 8192;
const RAW_LENGTH = 2000;
const SYSTEM =
  'Reply with only a JSON array of objects {"text": string, "link"?: string}, one object per post. No other text.';
const correction = (count: number): string =>
  `Your previous reply was not a valid JSON array. Reply with only a JSON array of ${count} objects, each with a "text" field.`;

/** The end of the array that starts at the given bracket, or -1. */
function arrayEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '[') depth++;
    else if (char === ']' && --depth === 0) return index;
  }
  return -1;
}

function toIdea(item: unknown): PostIdea | null {
  const object = (typeof item === 'string' ? { text: item } : item) as {
    text?: unknown;
    link?: unknown;
  } | null;
  if (typeof object?.text !== 'string') return null;
  const text = object.text.trim();
  if (text === '' || countCharacters(text) > TEXT_MAX.facebook) return null;
  if (object.link === undefined || object.link === null || object.link === '') {
    return { text, link: '' };
  }
  return typeof object.link === 'string' && isWebLink(object.link.trim())
    ? { text, link: object.link.trim() }
    : null;
}

/** Posts from the first array in an answer that has any. Prose and code fences are ignored. */
export function parsePosts(answer: string, count: number): PostIdea[] {
  for (let start = answer.indexOf('['); start >= 0; start = answer.indexOf('[', start + 1)) {
    const end = arrayEnd(answer, start);
    if (end < 0) continue;
    try {
      const items = JSON.parse(answer.slice(start, end + 1)) as unknown[];
      const ideas = items.flatMap((item) => toIdea(item) ?? []);
      if (ideas.length > 0) return ideas.slice(0, count);
    } catch {
      // A bracket in the prose.
    }
  }
  return [];
}

/** Removes the code fence or the quotes some models put around a text. */
export function cleanText(answer: string): string {
  const text = answer
    .trim()
    .replace(/^```[^\n]*\n([\s\S]*?)\n?```$/, '$1')
    .trim();
  const quoted = /^(?:"([\s\S]*)"|“([\s\S]*)”|'([\s\S]*)')$/.exec(text);
  const inner = quoted?.[1] ?? quoted?.[2] ?? quoted?.[3];
  // Quotes inside mean that the outer ones may belong to two different phrases.
  return inner !== undefined && !/["“”]/.test(inner) ? inner.trim() : text;
}

export function createPostWriter({
  prompts,
  posts,
  accounts,
  generate,
  getLanguage,
  warn = console.warn,
}: PostWriterDeps): PostWriter {
  let running = false;

  const askForPosts = async (input: GeneratePostsInput): Promise<GeneratePostsResult> => {
    const { count } = input;
    const request: GenerateRequest = {
      prompt: renderPrompt(prompts.get(input.templateId).body, {
        topic: input.topic.trim(),
        tone: input.tone.trim(),
        language: input.language.trim(),
        count: String(count),
      }),
      system: SYSTEM,
      maxTokens: MAX_TOKENS,
    };
    let { text } = await generate(request);
    let ideas = parsePosts(text, count);
    if (ideas.length === 0) {
      const followUp: GenerateRequest['followUp'] = [
        { role: 'assistant', text },
        { role: 'user', text: correction(count) },
      ];
      ({ text } = await generate({ ...request, followUp }));
      ideas = parsePosts(text, count);
    }
    if (ideas.length === 0) {
      warn(`The AI answer has no posts: ${text.slice(0, RAW_LENGTH)}`);
      return { ok: false, code: 'bad_response', detail: 'No posts in the answer', raw: text };
    }
    posts.createDrafts(
      ideas.map((idea) => ({ ...idea, accountIds: input.accountIds })),
      'llm',
    );
    return { ok: true, created: ideas.length };
  };

  return {
    async writePosts(input) {
      if (!isGenerateInputValid(input)) throw new CodedError('INVALID_PROMPT', 'Invalid input');
      if (running) throw new CodedError('AI_BUSY', 'Posts are already being written');
      running = true;
      try {
        return await askForPosts(input);
      } catch (err) {
        if (err instanceof AiError) return { ok: false, ...toAiFailure(err) };
        throw err;
      } finally {
        running = false;
      }
    },

    async writeVariation(baseText, accountId) {
      const { name, platform } = accounts.get(accountId);
      const language = getLanguage();
      const prompt = renderPrompt(prompts.get(builtInPromptId('variation', language)).body, {
        base_text: baseText,
        account_name: name,
        platform: PLATFORM_NAMES[platform],
        language: language === 'vi' ? 'Vietnamese' : 'English',
      });
      try {
        // The templates are the user's and say nothing about lengths.
        const limit = `\n\nAt most ${TEXT_MAX[platform]} characters.`;
        const full = platform === 'facebook' ? prompt : prompt + limit;
        const text = cleanText((await generate({ prompt: full, maxTokens: MAX_TOKENS })).text);
        if (text === '' || text === baseText.trim()) return { ok: false, unchanged: true };
        return { ok: true, text };
      } catch (err) {
        if (err instanceof AiError) return { ok: false, ...toAiFailure(err) };
        throw err;
      }
    },
  };
}
