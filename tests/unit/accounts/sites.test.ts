import { expect, it } from 'vitest';
import {
  createSites,
  isCheckpointUrl,
  isLoginUrl,
  isSiteUrl,
  isUnfinishedLoginUrl,
  loginUserOf,
} from '../../../src/main/accounts/sites';
import { validatePost } from '../../../src/shared/posts/rules';

const FACEBOOK = { loginUrl: 'https://www.facebook.com/', cookieDomain: 'facebook.com' };
const { facebook, instagram, threads } = createSites(FACEBOOK);
const cookie = (domain: string, name: string, value = '1') => ({ name, value, domain });

it('detects a finished Facebook login', () => {
  expect(loginUserOf(facebook, [cookie('.facebook.com', 'c_user', '9')])).toBe('9');
  expect(loginUserOf(facebook, [cookie('www.facebook.com', 'c_user')])).toBe('1');
  expect(loginUserOf(facebook, [cookie('.notfacebook.com', 'c_user')])).toBeNull();
  expect(loginUserOf(facebook, [cookie('.facebook.com', 'xs')])).toBeNull();
  expect(isUnfinishedLoginUrl(facebook, 'https://www.facebook.com/checkpoint/?next')).toBe(true);
  expect(isUnfinishedLoginUrl(facebook, 'https://www.facebook.com/two_step_verification/x')).toBe(
    true,
  );
  expect(isUnfinishedLoginUrl(facebook, 'https://www.facebook.com/?next=/checkpoint/')).toBe(false);
});

it('Instagram and Threads need the session cookie too, each on its own domain', () => {
  const login = (domain: string) => [
    cookie(domain, 'ds_user_id', '77'),
    cookie(domain, 'sessionid', 's'),
  ];
  expect(loginUserOf(instagram, login('.instagram.com'))).toBe('77');
  expect(loginUserOf(instagram, [cookie('.instagram.com', 'ds_user_id', '77')])).toBeNull();
  expect(loginUserOf(instagram, login('.threads.com'))).toBeNull();
  expect(loginUserOf(threads, login('.threads.com'))).toBe('77');
  // A login through Instagram is not a Threads login yet.
  expect(loginUserOf(threads, login('.instagram.com'))).toBeNull();
});

it('knows the login and check pages', () => {
  expect(isLoginUrl(instagram, 'https://www.instagram.com/accounts/login/?next=/')).toBe(true);
  expect(isLoginUrl(threads, 'https://www.threads.com/login')).toBe(true);
  expect(isLoginUrl(instagram, 'https://www.instagram.com/login.shop/')).toBe(false);
  expect(isCheckpointUrl(instagram, 'https://www.instagram.com/challenge/abc/')).toBe(true);
  expect(isCheckpointUrl(instagram, 'https://www.instagram.com/challenge.vn/')).toBe(false);
  expect(isCheckpointUrl(instagram, 'https://www.instagram.com/auth_platform/codeentry/')).toBe(
    false,
  );
  expect(
    isUnfinishedLoginUrl(instagram, 'https://www.instagram.com/auth_platform/codeentry/'),
  ).toBe(true);
  expect(isSiteUrl(threads, 'https://www.threads.net/')).toBe(true);
  expect(isSiteUrl(threads, 'https://notthreads.com/')).toBe(false);
});

it('tests can replace the addresses of Instagram and Threads', () => {
  const changed = createSites(FACEBOOK, '{"threads":{"homeUrl":"http://127.0.0.1/"}}');
  expect(changed.threads).toMatchObject({ homeUrl: 'http://127.0.0.1/', domains: threads.domains });
  expect(changed.instagram).toEqual(instagram);
});

it('counts the link as text where the user posts on the Threads website', () => {
  const errors = (type: 'personal' | 'profile') =>
    validatePost({
      ...{ text: 'a'.repeat(490), link: 'https://example.com/menu', mediaKinds: [] },
      accounts: [{ platform: 'threads', type }],
    }).errors;
  expect(errors('personal')).toEqual(['THREADS_TEXT']);
  expect(errors('profile')).toEqual([]);
});
