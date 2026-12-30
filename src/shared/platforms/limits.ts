import type { Platform } from '../accounts/types';

/** What the platforms accept. Video limits are in video-rules.json. */
export const TEXT_MAX: Record<Platform, number> = {
  facebook: 63_206,
  instagram: 2_200,
  threads: 500,
};
export const MEDIA_MAX: Record<Platform, number> = { facebook: 10, instagram: 10, threads: 20 };

/** Width divided by height of an image on Instagram, with room for rounded pixels. */
export const INSTAGRAM_IMAGE_RATIO = { min: 0.8, max: 1.91, tolerance: 0.01 };

/** Length as the platform counts it. An emoji is one character, but Threads counts its bytes. */
export function countText(platform: Platform, text: string): number {
  let count = 0;
  for (const character of text) {
    count +=
      platform === 'threads' && /\p{Extended_Pictographic}/u.test(character)
        ? new TextEncoder().encode(character).length
        : 1;
  }
  return count;
}

/** The text with the link at its end, unless the text already has it. */
export function withLink(
  { text, link }: { text: string; link: string },
  separator: string,
): string {
  if (link === '' || text.includes(link)) return text;
  return text.trim() === '' ? link : `${text}${separator}${link}`;
}

/** The text that counts for the limit. Text-only posts on Facebook and Threads have a field for links. */
export function publishedText(
  platform: Platform,
  content: { text: string; link: string; hasMedia: boolean },
): string {
  const separate = (platform === 'facebook' || platform === 'threads') && !content.hasMedia;
  return separate && content.text.trim() !== '' ? content.text : withLink(content, '\n');
}

/** The platform with the shortest limit; null without accounts. */
export function strictestPlatform(accounts: { platform: Platform }[]): Platform | null {
  const [first] = accounts
    .map(({ platform }) => platform)
    .sort((a, b) => TEXT_MAX[a] - TEXT_MAX[b]);
  return first ?? null;
}
