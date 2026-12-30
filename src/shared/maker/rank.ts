import { MAIN_LABELS } from '../samples/analysis';
import type { Rating } from '../samples/result';
import type { Sample, SamplePlatform } from '../samples/types';

type MainLabel = (typeof MAIN_LABELS)[number];

/** What the new post should be like. */
export interface Wish {
  platform: SamplePlatform;
  /** Everything the user wrote about the product and this post. */
  text: string;
  labels: Partial<Record<MainLabel, string>>;
}

/** Why a sample is suggested. */
export interface Reasons {
  labels: MainLabel[];
  words: string[];
  samePlatform: boolean;
  win: boolean;
  recent: boolean;
  unused: boolean;
}

export interface Suggestion {
  sample: Sample;
  reasons: Reasons;
}

export const SUGGESTIONS = 3;
const RECENT_DAYS = 90;
const DAY_MS = 86_400_000;
const WORDS_MAX = 3;
/** A longer word means something without its neighbors, also in Vietnamese. */
const LONG_WORD = 6;
const STOP_WORDS = new Set(
  (
    'và là của có cho với các những một này đó thì mà ở khi để từ được bị rất cũng không đã đang sẽ ' +
    'nhiều người mình bạn tôi như trong ngoài trên dưới nếu hay hoặc vì nên về ra vào lại chỉ còn ' +
    'the and for with that this from are was were you your our has have had not but can will who ' +
    'what when how why all any more most a an of to in on is it as at be by or we do does people'
  ).split(' '),
);

/** Pairs of neighbors, as most Vietnamese words are two syllables, and long single words. */
export function keywords(text: string): Set<string> {
  const found = new Set<string>();
  for (const part of text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}\s]+|\n/u)) {
    const words = part.split(/\s+/).filter(Boolean);
    words.forEach((word, index) => {
      if (STOP_WORDS.has(word) || /^\d+$/.test(word)) return;
      if (word.length >= LONG_WORD) found.add(word);
      const next = words[index + 1];
      if (next !== undefined && !STOP_WORDS.has(next)) found.add(`${word} ${next}`);
    });
  }
  return found;
}

/**
 * The best samples for a post: those that fit, then winners, recent and rarely used ones.
 * Losers are left out. today: YYYY-MM-DD
 */
export function suggestSamples(
  samples: Sample[],
  ratings: ReadonlyMap<string, Rating>,
  wish: Wish,
  today: string,
): Suggestion[] {
  const wanted = keywords(wish.text);
  const oldest = new Date(Date.parse(today) - RECENT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const ranked = samples.flatMap((sample) => {
    const result = ratings.get(sample.id)?.result ?? null;
    if (result === 'lose') return [];
    const known = keywords([sample.text, sample.note, ...sample.tags].join('\n'));
    const reasons: Reasons = {
      labels: MAIN_LABELS.filter(
        (name) => wish.labels[name] && wish.labels[name] === sample.analysis.labels[name],
      ),
      words: [...wanted].filter((word) => known.has(word)).slice(0, WORDS_MAX),
      samePlatform: sample.platform === wish.platform,
      win: result === 'win',
      recent: sample.publishedOn !== null && sample.publishedOn >= oldest,
      unused: sample.usedCount === 0,
    };
    const fit = reasons.labels.length * 3 + reasons.words.length + (reasons.samePlatform ? 2 : 0);
    const quality = result === 'win' ? 2 : result === 'average' ? 1 : 0;
    return { sample, reasons, order: [fit, quality, Number(reasons.recent), -sample.usedCount] };
  });
  ranked.sort((a, b) => {
    const index = a.order.findIndex((value, position) => value !== b.order[position]);
    if (index >= 0) return (b.order[index] ?? 0) - (a.order[index] ?? 0);
    return (b.sample.publishedOn ?? '').localeCompare(a.sample.publishedOn ?? '');
  });
  return ranked.slice(0, SUGGESTIONS).map(({ sample, reasons }) => ({ sample, reasons }));
}
