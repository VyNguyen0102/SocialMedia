import type { MetricValues, SamplePlatform } from '../samples/types';
import { textKey } from '../samples/text';

/** A post that is on the page the user looks at. */
export interface PagePost {
  /** Number of its place on the page. */
  element: number;
  platform: SamplePlatform;
  text: string;
  /** The website shows only the start of the text. */
  truncated: boolean;
  channel: string;
  link: string;
  /** YYYY-MM-DD */
  publishedOn: string | null;
  metrics: MetricValues;
  /** The sample with the same text, if there is one. */
  sampleId: string | null;
}

export interface PagePosts {
  /** False: posts cannot be read from this website. */
  supported: boolean;
  posts: PagePost[];
}

const COUNT = /([\d.,]*\d)\s*(k|m|b|n|tr|nghìn|triệu|tỷ)?(?![\p{L}\d])/iu;
const UNITS: Record<string, number> = {
  ...{ k: 1e3, n: 1e3, nghìn: 1e3, m: 1e6, tr: 1e6, triệu: 1e6, b: 1e9, tỷ: 1e9 },
};

/** Reads the number at the start of a text: 1.234, 1,2K and 1,2 triệu. Null if there is none. */
export function parseCount(text: string): number | null {
  const [, digits = '', unit] = COUNT.exec(text.trim().normalize('NFC')) ?? [];
  if (digits === '') return null;
  // With a unit, a separator starts the decimals; without one it only groups digits.
  if (unit === undefined) return Number(digits.replace(/\D/g, ''));
  const value = Number(digits.replace(',', '.'));
  return Number.isNaN(value) ? null : Math.round(value * (UNITS[unit.toLowerCase()] ?? 1));
}

const NUMBER = String.raw`[\d.,]*\d(?:\s*(?:k|m|b|n|tr|nghìn|triệu|tỷ))?`;
const WORDS = {
  views: String.raw`(${NUMBER})\s*(?:views|lượt xem)`,
  likes: String.raw`(?:all reactions|tất cả cảm xúc):?\s*(${NUMBER})(?![\p{L}\d])`,
  comments: String.raw`(${NUMBER})\s*(?:comments?|bình luận)`,
  shares: String.raw`(${NUMBER})\s*(?:shares?|lượt chia sẻ)`,
};

/** Lines with nothing but a number, between the reactions and the Like button. */
const BARE = new RegExp(
  String.raw`(?:all reactions|tất cả cảm xúc):?\s*(${NUMBER})\s*\n(?:\1[ \t]*\n)?((?:[ \t]*${NUMBER}[ \t]*\n)+)\s*(?:like|thích)`,
  'iu',
);

/** Finds the numbers in the line below a post, in English or Vietnamese. */
export function readCounts(line: string): MetricValues {
  const read = (pattern: string): number | null => {
    const found = new RegExp(pattern, 'iu').exec(line.normalize('NFC'))?.[1];
    return found === undefined ? null : parseCount(found);
  };
  const likes = read(WORDS.likes);
  // Facebook often shows only two numbers with icons: comments, then shares. One
  // number alone could be either.
  const bare =
    BARE.exec(line.normalize('NFC'))?.[2]
      ?.trim()
      .split(/\s*\n\s*/) ?? [];
  const [comments = null, shares = null] = bare.length === 2 ? bare.map(parseCount) : [];
  return {
    ...{ views: read(WORDS.views), likes },
    ...{ comments: read(WORDS.comments) ?? comments, shares: read(WORDS.shares) ?? shares },
  };
}

/** A post whose text was cut off is the same as the one with the whole text. */
function isSame(a: PagePost, b: PagePost): boolean {
  if (a.channel !== b.channel) return false;
  const [first, second] = [textKey(a.text), textKey(b.text)];
  return (
    first === second ||
    (a.truncated && second.startsWith(first)) ||
    (b.truncated && first.startsWith(second))
  );
}

/** Keeps the posts that the website removed after the user scrolled on. */
export function mergePosts(known: PagePost[], read: PagePost[]): PagePost[] {
  const result = [...known];
  for (const post of read) {
    const index = result.findIndex((other) => isSame(other, post));
    const old = result[index];
    if (!old) result.push(post);
    // The whole text stays if the page shows only the start again.
    else if (old.truncated || !post.truncated) result[index] = post;
  }
  return result;
}
