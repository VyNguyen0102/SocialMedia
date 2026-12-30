import { describe, expect, it } from 'vitest';
import type { MediaKind } from '../../../src/shared/media/types';
import {
  contentLock,
  countCharacters,
  countStatuses,
  derivePostStatus,
  validatePost,
} from '../../../src/shared/posts/rules';
import {
  addTag,
  removeTag,
  selectedAccounts,
  setAccount,
} from '../../../src/shared/posts/selection';
import type { PostStatus } from '../../../src/shared/posts/types';

const page = { platform: 'facebook', type: 'fanpage' } as const;
const profile = { platform: 'facebook', type: 'personal' } as const;
const threads = { platform: 'threads', type: 'profile' } as const;
const check = (post: Partial<Parameters<typeof validatePost>[0]>) =>
  validatePost({ text: '', link: '', mediaKinds: [], accounts: [], ...post });
const targets = (...statuses: PostStatus[]) => statuses.map((status) => ({ status }));

describe('validation', () => {
  it('TC-3: needs content and a web link', () => {
    expect(check({ text: ' \n' }).errors).toEqual(['EMPTY_POST']);
    expect(check({ link: 'https://example.com' }).errors).toEqual([]);
    expect(check({ mediaKinds: ['image'] }).errors).toEqual([]);
    for (const link of ['example dot com', 'ftp://x.com', 'javascript:alert(1)']) {
      expect(check({ text: 'x', link }).errors).toEqual(['INVALID_LINK']);
    }
  });

  it('TC-4: counts characters, and limits them per platform', () => {
    const longest = `😀${'a'.repeat(63_205)}`;
    expect([longest.length, countCharacters(longest)]).toEqual([63_207, 63_206]);
    expect(check({ text: longest, accounts: [page] }).errors).toEqual([]);
    expect(check({ text: `${longest}a`, accounts: [profile] }).errors).toEqual(['TEXT_TOO_LONG']);
    expect(check({ text: 'a'.repeat(500), accounts: [threads] }).errors).toEqual([]);
    expect(check({ text: 'a'.repeat(501), accounts: [threads] }).errors).toEqual(['THREADS_TEXT']);
    // Threads counts the four bytes of an emoji.
    expect(check({ text: `😀${'a'.repeat(497)}`, accounts: [threads] }).errors).toEqual([
      'THREADS_TEXT',
    ]);
    expect(check({ text: `${longest}a` }).errors).toEqual([]);
  });

  it('TC-8: media rules are errors for fanpages and warnings otherwise', () => {
    const images = (count: number): MediaKind[] => Array<MediaKind>(count).fill('image');
    for (const [mediaKinds, problem] of [
      [images(11), 'TOO_MANY_IMAGES'],
      [['video', 'video'], 'TOO_MANY_VIDEOS'],
      [['image', 'video'], 'MIXED_MEDIA'],
    ] as [MediaKind[], string][]) {
      expect(check({ mediaKinds, accounts: [page, profile] })).toEqual({
        errors: [problem],
        warnings: [],
      });
      for (const accounts of [[profile], []]) {
        expect(check({ mediaKinds, accounts })).toEqual({ errors: [], warnings: [problem] });
      }
    }
    for (const mediaKinds of [images(10), ['video']] as MediaKind[][]) {
      expect(check({ mediaKinds, accounts: [page] })).toEqual({ errors: [], warnings: [] });
    }
  });
});

it('SOC-37: rules for Instagram', () => {
  const instagram = { platform: 'instagram', type: 'business' } as const;
  const images = (count: number): MediaKind[] => Array<MediaKind>(count).fill('image');
  const errors = (text: string, count: number, link = '') =>
    check({ text, link, mediaKinds: images(count), accounts: [instagram] }).errors;
  expect(errors('Hi', 0)).toEqual(['INSTAGRAM_NEEDS_MEDIA']);
  expect(errors('a'.repeat(2200), 1)).toEqual([]);
  expect(errors('a'.repeat(2201), 1)).toEqual(['INSTAGRAM_TEXT']);
  // The link becomes part of the caption.
  expect(errors('a'.repeat(2190), 1, 'https://example.com')).toEqual(['INSTAGRAM_TEXT']);
  expect(errors('', 10)).toEqual([]);
  expect(errors('', 11)).toEqual(['INSTAGRAM_TOO_MANY']);
  expect(check({ mediaKinds: ['image', 'video'], accounts: [instagram] }).errors).toEqual([]);
});

it('TC-7: one status for the whole post', () => {
  expect(derivePostStatus([])).toBe('draft');
  expect(derivePostStatus(targets('draft', 'draft'))).toBe('draft');
  expect(derivePostStatus(targets('scheduled', 'scheduled'))).toBe('scheduled');
  expect(derivePostStatus(targets('posted', 'failed', 'posted'))).toBe('mixed');
  expect(countStatuses(targets('posted', 'failed', 'posted'))).toEqual({ posted: 2, failed: 1 });
  expect(contentLock(targets('posted', 'publishing'))).toBe('publishing');
  expect(contentLock(targets('posted', 'draft'))).toBe('posted');
  expect(contentLock(targets('scheduled', 'failed'))).toBeNull();
});

it('TC-2: tags add accounts and take only their own away', () => {
  let selection = setAccount({ manual: [], tags: {} }, 'hand', true);
  selection = addTag(selection, 'food', ['a', 'shared']);
  expect(selectedAccounts(selection)).toEqual(['hand', 'a', 'shared']);
  selection = addTag(selection, 'drinks', ['shared', 'b']);
  expect(selectedAccounts(selection)).toEqual(['hand', 'a', 'shared', 'b']);
  selection = removeTag(selection, 'food');
  expect(selectedAccounts(selection)).toEqual(['hand', 'shared', 'b']);
  selection = setAccount(selection, 'shared', false);
  expect(selectedAccounts(selection)).toEqual(['hand', 'b']);
});
