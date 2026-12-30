import { expect, it } from 'vitest';
import { createBookmarksRepository } from '../../../src/main/browser/bookmarks';
import { cleanAddress, pageName } from '../../../src/shared/browser/bookmarks';
import {
  mergePosts,
  parseCount,
  readCounts,
  type PagePost,
} from '../../../src/shared/browser/page-posts';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();

it.each([
  ['12', 12],
  ['1.234', 1234],
  ['1,2K', 1200],
  ['1.2K', 1200],
  ['3 triệu', 3_000_000],
  ['12 N', 12_000],
  ['5 trang', 5],
  ['', null],
  ['Thích', null],
])('reads the number %s', (text, count) => expect(parseCount(text)).toBe(count));

it('finds the numbers below a post in both languages', () => {
  expect(readCounts('Tất cả cảm xúc:\n1,2K\n34 bình luận\n5 lượt chia sẻ')).toEqual({
    ...{ views: null, likes: 1200, comments: 34, shares: 5 },
  });
  expect(readCounts('All reactions:\n87\n87\n1 comment\n2 shares\n10K views')).toEqual({
    ...{ views: 10_000, likes: 87, comments: 1, shares: 2 },
  });
  // Facebook without words, as it looked in December 2026.
  const bare = (numbers: string) =>
    readCounts(`\nAll reactions:\n4.3K\n${numbers}Like\nComment\n9`);
  expect(bare('142\n444\n')).toMatchObject({ likes: 4300, comments: 142, shares: 444 });
  expect(bare('4.3K\n142\n444\n')).toMatchObject({ comments: 142, shares: 444 });
  expect(bare('142\n')).toMatchObject({ likes: 4300, comments: null, shares: null });
  expect(readCounts('Like\nComment\nShare')).toEqual({
    ...{ views: null, likes: null, comments: null, shares: null },
  });
});

it('keeps posts that left the page, and prefers the whole text', () => {
  const post = (text: string, truncated = false, channel = 'A'): PagePost => ({
    ...{ element: 1, platform: 'facebook', text, truncated, channel, link: '' },
    ...{ publishedOn: null, metrics: readCounts(''), sampleId: null },
  });
  const texts = (posts: PagePost[]) => posts.map(({ text }) => text);
  const first = mergePosts([], [post('Mở đầu', true), post('Khác')]);
  const whole = mergePosts(first, [post('Mở đầu và kết')]);
  expect(texts(whole)).toEqual(['Mở đầu và kết', 'Khác']);
  expect(texts(mergePosts(whole, [post('Mở đầu', true)]))).toEqual(texts(whole));
  expect(texts(mergePosts(whole, [post('Khác', false, 'B'), post('Khác nữa')]))).toHaveLength(4);
});

it('cleans addresses and names of pages', () => {
  expect(cleanAddress('https://www.facebook.com/groups/1/?__cft__[0]=a&ref=share#x')).toBe(
    'https://www.facebook.com/groups/1/',
  );
  expect(cleanAddress('https://www.facebook.com/profile.php?id=7&fbclid=a')).toBe(
    'https://www.facebook.com/profile.php?id=7',
  );
  expect(pageName('(20+) Hội Mẹ Bỉm | Facebook')).toBe('Hội Mẹ Bỉm');
});

it('bookmarks are kept once per account and go away with it', () => {
  const db = openDb();
  const { account } = setupPosts(db);
  const bookmarks = createBookmarksRepository(() => db);
  const [lan, minh] = [account('Lan', 'personal'), account('Minh', 'personal')];
  const url = 'https://www.facebook.com/groups/1/';
  bookmarks.save({ accountId: lan, url: `${url}?ref=x`, name: ' Nhóm ' });
  bookmarks.save({ accountId: lan, url, name: 'Nhóm mới' });
  bookmarks.save({ accountId: minh, url, name: '' });
  expect(bookmarks.list().map(({ accountId, name }) => [accountId, name])).toEqual([
    [lan, 'Nhóm mới'],
    [minh, url],
  ]);
  expect(() => bookmarks.save({ accountId: lan, url: 'file:///x', name: 'x' })).toThrow();
  db.prepare('DELETE FROM accounts WHERE id = ?').run(minh);
  expect(bookmarks.list()).toHaveLength(1);
});
