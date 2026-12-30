import { textKey } from '../samples/text';
import type { SamplePlatform } from '../samples/types';

/** A warning about a draft. None of them forbids saving. */
export type Finding =
  /** Passages that are also in a sample. */
  | { kind: 'copied'; passages: string[] }
  /** Many short parts are the same as in one sample. percent: 0 to 100 */
  | { kind: 'similar'; percent: number }
  | { kind: 'cliche'; words: string[] }
  /** Numbers that are not in the facts, as written. */
  | { kind: 'number'; numbers: string[] }
  | { kind: 'longSentence'; sentence: string; words: number }
  /** lines: estimate for a phone */
  | { kind: 'longParagraph'; paragraph: string; lines: number };

/** Words the user does not want to see in a post. Case and punctuation do not matter. */
export const DEFAULT_CLICHES = [
  ...['siêu phẩm', 'đỉnh cao', 'hoàn hảo', 'đẳng cấp', 'thần thánh', 'có một không hai'],
  ...['không thể bỏ lỡ', 'nâng tầm', 'game changer', 'must have', 'next level', 'unleash'],
  ...['revolutionary', 'look no further'],
];
export const CLICHE_LIMITS = { count: 200, length: 50 };

export const isClicheList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= CLICHE_LIMITS.count &&
  value.every(
    (word) => typeof word === 'string' && word.trim() !== '' && word.length <= CLICHE_LIMITS.length,
  );

/** So many words in a row are no coincidence. Vietnamese counts syllables. */
const COPIED_WORDS = 8;
const PART_WORDS = 3;
const SIMILAR_MIN_PARTS = 10;
const SIMILAR_SHARE = 0.4;
/** From here on, a sentence or a paragraph is too long for Threads. */
const SENTENCE_WORDS = 20;
const PARAGRAPH_LINES = 3;
const LINE_CHARACTERS = 50;

interface Word {
  key: string;
  start: number;
  end: number;
}

const wordsOf = (text: string): Word[] =>
  [...text.matchAll(/[\p{L}\p{N}]+/gu)].map(({ 0: word, index }) => ({
    ...{ key: word.toLowerCase(), start: index, end: index + word.length },
  }));

/** Every run of so many words. The index is that of its first word. */
const runsOf = (words: Word[], size: number): string[] =>
  words.slice(size - 1).map((_, index) =>
    words
      .slice(index, index + size)
      .map(({ key }) => key)
      .join(' '),
  );

function copiedFrom(text: string, samples: string[], facts: string): Finding[] {
  const words = wordsOf(text);
  const known = new Set(samples.flatMap((sample) => runsOf(wordsOf(sample), COPIED_WORDS)));
  // A sample may be a post about the same product.
  const own = new Set(runsOf(wordsOf(facts), COPIED_WORDS));
  const passages: string[] = [];
  let from: number | null = null;
  const runs = runsOf(words, COPIED_WORDS);
  for (let index = 0; index <= runs.length; index++) {
    const run = runs[index];
    const copied = run !== undefined && known.has(run) && !own.has(run);
    if (copied) from ??= index;
    else if (from !== null) {
      const last = words[index - 1 + COPIED_WORDS - 1];
      passages.push(text.slice(words[from]?.start, last?.end));
      from = null;
    }
  }
  if (passages.length > 0) return [{ kind: 'copied', passages }];
  const key = textKey(text);
  if (key !== '' && samples.some((sample) => textKey(sample) === key)) {
    return [{ kind: 'copied', passages: [text.trim()] }];
  }

  const ownParts = new Set(runsOf(wordsOf(facts), PART_WORDS));
  const parts = [...new Set(runsOf(words, PART_WORDS))].filter((part) => !ownParts.has(part));
  if (parts.length < SIMILAR_MIN_PARTS) return [];
  const shares = samples.map((sample) => {
    const other = new Set(runsOf(wordsOf(sample), PART_WORDS));
    return parts.filter((part) => other.has(part)).length / parts.length;
  });
  const share = Math.max(0, ...shares);
  return share >= SIMILAR_SHARE ? [{ kind: 'similar', percent: Math.round(share * 100) }] : [];
}

const UNITS: Record<string, number> = { k: 1e3, nghìn: 1e3, ngàn: 1e3, tr: 1e6, triệu: 1e6 };

/** Numbers as written, by their value: 50k, 50.000 and 50 nghìn are the same. */
function numbersOf(text: string): Map<string, string> {
  const plain = text
    .replace(/https?:\/\/\S+/g, ' ')
    // The numbers of a list.
    .replace(/\d\uFE0F?\u20E3/g, ' ')
    .replace(/^\s*\d{1,2}[.):/](?=\s)/gm, ' ');
  const found = new Map<string, string>();
  const pattern = /(\d+(?:[.,]\d+)*)(?:\s?(k|nghìn|ngàn|tr|triệu)(?![\p{L}\p{N}]))?/giu;
  for (const [written, digits = '', unit = ''] of plain.matchAll(pattern)) {
    const number = /^\d{1,3}(?:[.,]\d{3})+$/.test(digits)
      ? Number(digits.replace(/[.,]/g, ''))
      : Number(digits.replace(',', '.'));
    const value = number * (UNITS[unit.toLowerCase()] ?? 1);
    const key = Number.isNaN(value) ? digits : String(Math.round(value * 1e6) / 1e6);
    if (!found.has(key)) found.set(key, written);
  }
  return found;
}

function tooLongForThreads(text: string): Finding[] {
  const longest = text
    .split(/\n|(?<=[.!?…])\s+/)
    .map((sentence) => ({ sentence: sentence.trim(), words: wordsOf(sentence).length }))
    .reduce((a, b) => (b.words > a.words ? b : a));
  const tallest = text
    .split(/\n\s*\n/)
    .map((block) => ({
      paragraph: block.trim(),
      lines: block
        .trim()
        .split('\n')
        .reduce((sum, line) => sum + Math.ceil([...line.trim()].length / LINE_CHARACTERS), 0),
    }))
    .reduce((a, b) => (b.lines > a.lines ? b : a));
  return [
    ...(longest.words >= SENTENCE_WORDS ? [{ kind: 'longSentence' as const, ...longest }] : []),
    ...(tallest.lines >= PARAGRAPH_LINES ? [{ kind: 'longParagraph' as const, ...tallest }] : []),
  ];
}

/** Everything that code can say about a draft, without any provider. */
export function checkDraft(draft: {
  text: string;
  platform: SamplePlatform;
  samples: string[];
  /** All the user wrote about the product and the post. Without it, numbers are not checked. */
  facts: string;
  cliches: string[];
}): Finding[] {
  const text = draft.text.normalize('NFC');
  if (text.trim() === '') return [];
  const facts = draft.facts.normalize('NFC');
  const keyOf = (value: string): string =>
    ` ${wordsOf(value.normalize('NFC'))
      .map(({ key }) => key)
      .join(' ')} `;
  const key = keyOf(text);
  const cliches = draft.cliches.filter((word) => {
    const wanted = keyOf(word);
    return wanted.trim() !== '' && key.includes(wanted);
  });
  const known = numbersOf(facts);
  const numbers =
    facts.trim() === ''
      ? []
      : [...numbersOf(text)].flatMap(([value, written]) => (known.has(value) ? [] : written));
  return [
    ...copiedFrom(
      text,
      draft.samples.map((sample) => sample.normalize('NFC')),
      facts,
    ),
    ...(numbers.length > 0 ? [{ kind: 'number' as const, numbers }] : []),
    ...(cliches.length > 0 ? [{ kind: 'cliche' as const, words: cliches }] : []),
    ...(draft.platform === 'threads' ? tooLongForThreads(text) : []),
  ];
}
