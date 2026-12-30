import { describe, expect, it, vi } from 'vitest';
import { AiError } from '../../../src/main/ai/http';
import type { GenerateRequest } from '../../../src/main/ai/llm';
import { createDraftReviewer } from '../../../src/main/maker/writer';
import { checkDraft, DEFAULT_CLICHES, isClicheList } from '../../../src/shared/maker/check';
import { NO_FACTS } from '../../../src/shared/maker/product';
import { buildReviewPrompt, parseReview } from '../../../src/shared/maker/review';

const check = (text: string, change: Partial<Parameters<typeof checkDraft>[0]> = {}) =>
  checkDraft({
    ...{ text, platform: 'facebook', samples: [], facts: '', cliches: [] },
    ...change,
  });

describe('copied words', () => {
  const samples = ['Đừng mua kem chống nắng nếu chưa đọc hết bài này. Mình đã sai suốt hai năm.'];

  it('finds a passage of eight words, whatever its case and punctuation', () => {
    const text = 'Nghe nè: đừng mua kem CHỐNG nắng, nếu chưa đọc hết bài này nha!';
    expect(check(text, { samples })).toEqual([
      { kind: 'copied', passages: ['đừng mua kem CHỐNG nắng, nếu chưa đọc hết bài này'] },
    ]);
  });

  it('allows seven words, and passages of the product facts', () => {
    expect(check('Đừng mua kem chống nắng nếu chưa hỏi mình', { samples })).toEqual([]);
    const text = 'Đừng mua kem chống nắng nếu chưa đọc';
    expect(check(text, { samples })).toHaveLength(1);
    expect(check(text, { samples, facts: text })).toEqual([]);
  });

  it('finds a short sample that was copied as a whole', () => {
    expect(check('hôm nay  bán gì?', { samples: ['Hôm nay bán gì?'] })).toMatchObject([
      { kind: 'copied' },
    ]);
  });

  it('finds a sample with only a few words changed', () => {
    const sample = 'một hai ba bốn năm sáu bảy tám chín mười trăm nghìn vạn';
    const text = sample.replace('sáu', 'KHÁC');
    expect(check(text, { samples: ['Không liên quan gì', sample] })).toMatchObject([
      { kind: 'similar' },
    ]);
  });
});

describe('numbers', () => {
  const numbers = (text: string, facts = 'Giá 50.000đ, SPF 50, giảm 1,5 lần') => {
    const [finding] = check(text, { facts });
    return finding?.kind === 'number' ? finding.numbers : [];
  };

  it('finds numbers that are not in the facts', () => {
    expect(numbers('Chỉ 50k, SPF50, 98% khách khen, 98 lần')).toEqual(['98']);
    expect(numbers('50 nghìn hoặc 1.5 hoặc 50,000')).toEqual([]);
    expect(numbers('Hơn 2 triệu người, 15 ngày')).toEqual(['2 triệu', '15']);
  });

  it('ignores lists and links, and needs facts', () => {
    expect(numbers('1. Rửa mặt\n2) Bôi kem\n3️⃣ Xong https://x.com/99')).toEqual([]);
    expect(numbers('Có 98 khách', ' ')).toEqual([]);
  });
});

it('finds worn-out words only as whole words', () => {
  const words = (text: string, cliches = DEFAULT_CLICHES) => {
    const [finding] = check(text, { cliches });
    return finding?.kind === 'cliche' ? finding.words : [];
  };
  expect(words('SIÊU PHẨM này là một game-changer')).toEqual(['siêu phẩm', 'game changer']);
  // The same letters in another Unicode form.
  expect(words('siêu phẩm'.normalize('NFD'))).toEqual(['siêu phẩm']);
  expect(words('đỉnh caolanh', ['đỉnh cao', '!!'])).toEqual([]);
});

it('Threads: sentences under 20 words and paragraphs under 3 lines', () => {
  const words = (count: number) => Array.from({ length: count }, () => 'à').join(' ');
  const kinds = (text: string, platform: 'threads' | 'facebook' = 'threads') =>
    check(text, { platform }).map(({ kind }) => kind);
  expect(kinds(`${words(19)}. ${words(19)}!`)).toEqual([]);
  expect(kinds(words(20))).toEqual(['longSentence']);
  expect(kinds('a\nb\n\nc\nd')).toEqual([]);
  expect(kinds('a\nb\nc')).toEqual(['longParagraph']);
  expect(kinds('a'.repeat(101))).toEqual(['longParagraph']);
  expect(kinds(`${words(20)}\nb\nc`, 'facebook')).toEqual([]);
});

it('says nothing about an empty draft', () => {
  expect(check(' \n ', { platform: 'threads', samples: [''] })).toEqual([]);
});

it('isClicheList', () => {
  expect(isClicheList(DEFAULT_CLICHES)).toBe(true);
  expect(isClicheList([])).toBe(true);
  for (const bad of ['a', [''], [1], ['a'.repeat(51)], Array.from({ length: 201 }, () => 'a')]) {
    expect(isClicheList(bad)).toBe(false);
  }
});

describe('review by AI', () => {
  const text = 'Kem này trị mụn sau 1 đêm.';
  const input = { text, product: { ...NO_FACTS, name: 'Kem A' }, brief: 'Tết' };

  it('the prompt has the facts and the post', () => {
    for (const language of ['en', 'vi'] as const) {
      const prompt = buildReviewPrompt(input, language);
      expect(prompt).toContain(`<post>\n${text}\n</post>`);
      expect(prompt).toMatch(/<facts>\n.+: Kem A\nTết\n<\/facts>/);
    }
  });

  it('keeps known problems, and drops quotes that are not in the post', () => {
    const problems = [
      { kind: 'invented', quote: 'trị mụn', reason: ' Không có. ' },
      { kind: 'risky', quote: 'khỏi hẳn', reason: 'Quá đà.' },
      { kind: 'other', quote: '', reason: 'x' },
      ...[null, { kind: 'risky' }],
    ];
    expect(parseReview(`Đây: ${JSON.stringify({ problems })}`, text)).toEqual([
      { kind: 'invented', quote: 'trị mụn', reason: 'Không có.' },
      { kind: 'risky', quote: '', reason: 'Quá đà.' },
    ]);
    expect(parseReview('{"problems": []}', text)).toEqual([]);
    // Not the same as a post without problems.
    expect(parseReview('{"problems": [{"kind": "other"}]}', text)).toBeNull();
    expect(parseReview('All good!', text)).toBeNull();
  });

  it('asks a second time, and describes errors', async () => {
    const answers: (string | Error)[] = ['Hmm', '{"problems": []}', new AiError('auth', 'No', 401)];
    const generate = vi.fn((_request: GenerateRequest) => {
      const answer = answers.shift() ?? '';
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ text: answer, model: 'm' });
    });
    const review = createDraftReviewer({ generate, getLanguage: () => 'vi' });
    expect(await review(input)).toEqual({ ok: true, problems: [] });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(await review(input)).toMatchObject({ ok: false, code: 'auth' });
    await expect(review({ ...input, product: NO_FACTS })).rejects.toThrow();
    expect(generate).toHaveBeenCalledTimes(3);
  });
});
