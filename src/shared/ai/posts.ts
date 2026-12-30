import { TEXT_MAX } from '../platforms/limits';
import { countCharacters, isWebLink } from '../posts/rules';
import { jsonEnd, parseJson } from './json';

export interface PostIdea {
  text: string;
  link: string;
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
    const end = jsonEnd(answer, start);
    if (end < 0) continue;
    try {
      const items = parseJson(answer.slice(start, end + 1)) as unknown[];
      const ideas = items.flatMap((item) => toIdea(item) ?? []);
      if (ideas.length > 0) return ideas.slice(0, count);
    } catch {
      // A bracket in the prose.
    }
  }
  return [];
}
