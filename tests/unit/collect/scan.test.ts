import { expect, it } from 'vitest';
import {
  chooseTop,
  createPostList,
  isScannable,
  scanUrl,
  sourceUrl,
  type ScannedPost,
} from '../../../src/shared/collect/scan';

const post = (text: string, likes: number | null = null, more: Partial<ScannedPost> = {}) => ({
  ...{ platform: 'facebook' as const, text, truncated: false, channel: 'A', link: '' },
  ...{ publishedOn: null, metrics: { views: null, likes, comments: null, shares: null }, ...more },
});
const same = (value: ScannedPost): ScannedPost => value;

it.each([
  [412, 83],
  [35, 7],
  [1, 1],
])('chooses 20%% of %i posts', (count, chosen) => {
  const posts = Array.from({ length: count }, (_, index) => post(`Bài ${String(index)}`, index));
  expect(chooseTop(posts, 20).chosen).toHaveLength(chosen);
});

it('ranks by likes and comments, and never chooses posts without numbers', () => {
  const comments = (likes: number, count: number) => ({
    metrics: { views: null, likes, comments: count, shares: 999 },
  });
  const posts = [
    ...[post('một', 5), post('không'), post('hai', 0, comments(3, 7))],
    ...[post('ba', 0, comments(7, 3)), post('BỐN', 1), post('bốn', 50, { channel: 'B' })],
  ];
  const { read, chosen } = chooseTop(posts, 100);
  expect(read).toBe(5);
  expect(chosen.map(({ text }) => text)).toEqual(['bốn', 'hai', 'ba', 'một']);
});

it('counts a post once: same link, same author and text, or a text that was cut off', () => {
  const list = createPostList<ScannedPost>();
  expect(list.add(post('Mở đầu', null, { truncated: true }), same)).not.toBeNull();
  expect(list.add(post('Mở đầu và kết', 4), same)).toMatchObject({ truncated: false });
  // The page shows only the start again.
  expect(list.add(post('Mở đầu', 4, { truncated: true }), same)).toBeNull();
  expect(list.add(post('Mở đầu và kết'), same)).toBeNull();
  expect(list.posts).toMatchObject([{ text: 'Mở đầu và kết', metrics: { likes: 4 } }]);
  list.add(post('Mở đầu và kết', 1, { channel: 'B' }), same);
  list.add(post('Cũ', 1, { link: 'https://x.test/1' }), same);
  list.add(post('Đã sửa', 1, { link: 'https://x.test/1' }), same);
  expect(list.posts.map(({ text }) => text)).toEqual(['Mở đầu và kết', 'Mở đầu và kết', 'Đã sửa']);
});

it('knows which pages can be scanned', () => {
  const facebook = (path: string) => isScannable('facebook', `https://www.facebook.com${path}`);
  expect(['/', '/home.php', '/groups/feed/', '/groups/', '/watch/?v=1'].some(facebook)).toBe(false);
  expect(
    ['/groups/1/', '/groups/feedback', '/profile.php?id=1', '/quan', '/watches'].every(facebook),
  ).toBe(true);
  expect(isScannable('threads', 'https://www.threads.com/')).toBe(false);
  expect(isScannable('threads', 'https://www.threads.com/@quan')).toBe(true);
});

it('opens groups with the newest posts first, and knows a page by any address', () => {
  const group = 'https://web.facebook.com/groups/1/?ref=x';
  expect(scanUrl('facebook', group)).toBe(
    'https://web.facebook.com/groups/1/?sorting_setting=CHRONOLOGICAL',
  );
  expect(scanUrl('facebook', 'https://www.facebook.com/quan')).toBe(
    'https://www.facebook.com/quan',
  );
  expect(sourceUrl(scanUrl('facebook', group))).toBe('https://www.facebook.com/groups/1');
  expect(sourceUrl('https://www.facebook.com/profile.php?id=7')).toContain('id=7');
});
