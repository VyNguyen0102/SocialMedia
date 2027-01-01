import type { SamplePlatform } from '../../shared/samples/types';
import { METRICS } from '../../shared/samples/types';
import { cleanAddress } from '../../shared/browser/bookmarks';
import { parseCount, readCounts, type PagePost } from '../../shared/browser/page-posts';
import { SAMPLE_LIMITS } from '../../shared/samples/rules';
import type { Page } from '../assisted/page';

/** What the script finds, before anything is worked out from it. */
interface RawPost {
  element: number;
  text: string;
  truncated: boolean;
  channel: string;
  link: string;
  day: string;
  /** Text below the post. */
  below: string;
  counts: Partial<Record<(typeof METRICS)[number], string>>;
}

// Runs in the page and only reads it. Every post element gets a number, so that a
// later call finds it again.
const COMMON = `
  const state = (globalThis.smmPosts ??= { next: 1, numbers: new WeakMap(), elements: new Map() });
  const numberOf = (element) => {
    let number = state.numbers.get(element);
    if (number === undefined) {
      number = state.next++;
      state.numbers.set(element, number);
      state.elements.set(number, new WeakRef(element));
    }
    return number;
  };
  const isShown = (element) =>
    element.getClientRects().length > 0 && (!onlyNear || isNear(element));
  const isNear = (element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return bottom > -2 * innerHeight && top < 3 * innerHeight;
  };
  const outermost = (elements) =>
    elements.filter((element) => !elements.some((other) => other !== element && other.contains(element)));
  const MORE = /^(see more|xem thêm)$/i;
  const moreButton = (element) =>
    [...element.querySelectorAll('[role="button"], button')].find(
      (button) => !button.closest('a[href]') && MORE.test(button.textContent.normalize('NFC').trim()),
    );
  const strip = (text) => text.normalize('NFC').replace(/(…|\\.\\.\\.)?\\s*(see more|xem thêm|see less|ẩn bớt)\\s*$/i, '').trim();
`;

const FACEBOOK = `
  const MESSAGE = '[data-ad-rendering-role="story_message"], [data-ad-comet-preview="message"], [data-ad-preview="message"]';
  const NAME = '[data-ad-rendering-role="profile_name"], h2, h3, h4';
  const POST = '[aria-posinset], [role="feed"] > div, [role="article"]';
  const postOf = (message) => {
    const post = message.closest('[aria-posinset], [role="article"]') ?? message.closest('[role="feed"] > div');
    if (post) return post;
    let element = message;
    for (let step = 0; step < 15 && element.parentElement; step++) {
      element = element.parentElement;
      if (element.querySelector(NAME)) return element;
    }
    return null;
  };
  const messageOf = (post) => {
    const marked = post.querySelector(MESSAGE);
    if (marked) return marked;
    // Short posts on a colored background have no mark. Comments are articles inside the post.
    const texts = [...post.querySelectorAll('div[dir="auto"]')].filter(
      (element) =>
        isShown(element) &&
        !element.closest('h2, h3, h4, a, [role="button"], [contenteditable="true"]') &&
        (element.closest('[role="article"]') ?? post).contains(post),
    );
    return texts.sort((a, b) => b.innerText.length - a.innerText.length)[0];
  };
  const find = () => {
    const posts = new Set(document.querySelectorAll(POST));
    for (const message of document.querySelectorAll(MESSAGE)) {
      const post = postOf(message);
      if (post) posts.add(post);
    }
    return outermost([...posts].filter(isShown));
  };
  const read = (post) => {
    const message = messageOf(post);
    if (!message) return null;
    const heading = [...post.querySelectorAll(NAME)].find((element) => element.innerText.trim() !== '');
    const name = heading?.querySelector('a, strong') ?? heading;
    const link = [...post.querySelectorAll('a[href]')].find(({ href }) =>
      /\\/(posts|permalink|videos|reel)\\/|[?&]story_fbid=|\\/permalink\\.php/.test(href) && !/[?&]comment_id=/.test(href),
    );
    const all = post.innerText;
    const start = all.indexOf(message.innerText);
    // Newer pages show the numbers only inside the buttons.
    const count = (name) => {
      const mark = post.querySelector('[data-ad-rendering-role="' + name + '_button"]');
      return (mark?.closest('[role="button"]') ?? mark)?.innerText ?? '';
    };
    return {
      text: strip(message.innerText),
      truncated: Boolean(moreButton(message)),
      channel: name?.innerText ?? '',
      link: link?.href ?? '',
      day: '',
      below: all.slice(start < 0 ? 0 : start + message.innerText.length).slice(0, 2000),
      counts: { likes: count('like'), comments: count('comment'), shares: count('share') },
    };
  };
`;

const THREADS = `
  const find = () =>
    outermost([...document.querySelectorAll('[data-pressable-container="true"]')].filter(isShown));
  const read = (post) => {
    const texts = outermost(
      [...post.querySelectorAll('span[dir="auto"], div[dir="auto"]')].filter(
        (element) => !element.closest('a, button, [role="button"], time') && !element.querySelector('time'),
      ),
    );
    const author = [...post.querySelectorAll('a[href*="/@"]')].find((link) => link.innerText.trim() !== '');
    const time = post.querySelector('time[datetime]');
    const link = time?.closest('a[href]') ?? post.querySelector('a[href*="/post/"]');
    const count = (labels) => {
      const icon = [...post.querySelectorAll('svg')].find((svg) =>
        labels.includes((svg.getAttribute('aria-label') ?? svg.querySelector('title')?.textContent ?? '').normalize('NFC')),
      );
      return icon?.closest('[role="button"], button')?.innerText ?? '';
    };
    return {
      text: strip(texts.map((element) => element.innerText.trim()).filter(Boolean).join('\\n')),
      truncated: Boolean(moreButton(post)),
      channel: author?.innerText ?? '',
      link: link?.href ?? '',
      day: time?.getAttribute('datetime')?.slice(0, 10) ?? '',
      below: '',
      counts: {
        likes: count(['Like', 'Unlike', 'Thích', 'Bỏ thích']),
        comments: count(['Reply', 'Comment', 'Trả lời', 'Bình luận']),
        shares: count(['Repost', 'Đăng lại']),
      },
    };
  };
`;

const SCRIPTS: Record<SamplePlatform, string> = {
  facebook: COMMON + FACEBOOK,
  threads: COMMON + THREADS,
};

const POSTS_MAX = 100;

/** near: only posts around the visible part, however many the page has. */
export async function readPagePosts(
  page: Pick<Page, 'evaluate'>,
  platform: SamplePlatform,
  isOwnLink: (url: string) => boolean,
  near = false,
): Promise<Omit<PagePost, 'sampleId'>[]> {
  const raw = (await page.evaluate(`(() => {
    const onlyNear = ${String(near)};
    ${SCRIPTS[platform]}
    return find()${near ? '' : `.slice(0, ${String(POSTS_MAX)})`}.flatMap((post) => {
      const found = read(post);
      return found && found.text !== '' ? [{ element: numberOf(post), ...found }] : [];
    });
  })()`)) as RawPost[];
  return raw.map(({ element, text, truncated, channel, link, day, below, counts }) => {
    const metrics = readCounts(below);
    for (const metric of METRICS) metrics[metric] ??= parseCount(counts[metric] ?? '');
    return {
      ...{ element, platform, text, truncated, metrics },
      channel: channel.replace(/\s+/g, ' ').trim().slice(0, SAMPLE_LIMITS.channel),
      link: isOwnLink(link) ? cleanAddress(link) : '',
      publishedOn: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null,
    };
  });
}

/**
 * Shows the whole text of a post, which the website cut off. The only thing it clicks is
 * "See more" inside this post. False if the post is no longer on the page.
 */
export async function showWholePost(
  page: Pick<Page, 'evaluate'>,
  platform: SamplePlatform,
  element: number,
  start: string,
): Promise<boolean> {
  return (await page.evaluate(`(async () => {
    const onlyNear = false;
    ${SCRIPTS[platform]}
    const post = state.elements.get(${String(element)})?.deref();
    // The website uses its elements again for other posts.
    if (!post?.isConnected || !read(post)?.text.startsWith(${JSON.stringify(start)})) return false;
    moreButton(post)?.click();
    for (let tries = 0; tries < 20; tries++) {
      if (read(post)?.truncated === false) return true;
      await new Promise((done) => setTimeout(done, 100));
    }
    return false;
  })()`)) as boolean;
}
