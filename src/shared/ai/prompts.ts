import type { UiLanguage } from '../settings/schema';

export const PROMPT_KINDS = ['post', 'variation', 'image', 'video'] as const;
export type PromptKind = (typeof PROMPT_KINDS)[number];

export interface PromptTemplate {
  id: string;
  kind: PromptKind;
  /** Empty for the built-in ones; the window shows a translated name. */
  name: string;
  body: string;
  builtIn: boolean;
  /** A built-in template with a text of the user. */
  edited: boolean;
}

export const PROMPT_VARIABLES: Record<PromptKind, readonly string[]> = {
  post: ['topic', 'tone', 'language', 'count'],
  variation: ['base_text', 'account_name', 'platform', 'language'],
  image: ['post_text', 'style'],
  video: ['post_text', 'style'],
};

const POST_EN = `Write {{count}} different social media posts about: {{topic}}

Tone: {{tone}}
Language: {{language}}

Each post stands on its own, starts with a strong first line and ends with a question or a call to action. Use emojis and hashtags sparingly.`;
const POST_VI = `Viết {{count}} bài đăng mạng xã hội khác nhau về: {{topic}}

Giọng văn: {{tone}}
Ngôn ngữ: {{language}}

Mỗi bài đọc riêng được, có câu mở đầu thu hút và kết bằng một câu hỏi hoặc lời kêu gọi. Dùng ít biểu tượng cảm xúc và hashtag.`;
const VARIATION_EN = `Rewrite this post for the {{platform}} account "{{account_name}}". Keep the meaning, all facts, links and the language of the original, but change the wording and the first line. Answer with the new post only.

{{base_text}}`;
const VARIATION_VI = `Viết lại bài đăng này cho tài khoản {{platform}} "{{account_name}}". Giữ nguyên ý nghĩa, mọi thông tin, liên kết và ngôn ngữ của bài gốc, nhưng đổi cách diễn đạt và câu mở đầu. Chỉ trả lời bằng bài mới.

{{base_text}}`;

const BUILT_IN: Record<PromptKind, Record<UiLanguage, string>> = {
  post: { en: POST_EN, vi: POST_VI },
  variation: { en: VARIATION_EN, vi: VARIATION_VI },
  image: {
    en: 'Photo for a social post about: {{post_text}}. Style: {{style}}',
    vi: 'Ảnh cho bài đăng mạng xã hội về: {{post_text}}. Phong cách: {{style}}',
  },
  video: {
    en: 'Short video for a social post about: {{post_text}}. Style: {{style}}',
    vi: 'Video ngắn cho bài đăng mạng xã hội về: {{post_text}}. Phong cách: {{style}}',
  },
};

export const builtInPromptId = (kind: PromptKind, language: UiLanguage): string =>
  `${kind}.${language}`;

export function builtInPrompts(): PromptTemplate[] {
  return PROMPT_KINDS.flatMap((kind) =>
    (['en', 'vi'] as const).map((language) => ({
      ...{ id: builtInPromptId(kind, language), kind, name: '', body: BUILT_IN[kind][language] },
      ...{ builtIn: true, edited: false },
    })),
  );
}

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Fills in all variables at once, so a value with "{{" stays as it is. */
export function renderPrompt(body: string, values: Record<string, string>): string {
  return body.replace(PLACEHOLDER, (_match, name: string) =>
    Object.hasOwn(values, name) ? (values[name] ?? '') : '',
  );
}

/** The first variable that does not exist for the kind, or null. */
export function unknownVariable(kind: PromptKind, body: string): string | null {
  for (const [, name = ''] of body.matchAll(PLACEHOLDER)) {
    if (!PROMPT_VARIABLES[kind].includes(name)) return name;
  }
  return null;
}

export const PROMPT_NAME_MAX = 80;
export const PROMPT_BODY_MAX = 10_000;

export type PromptProblem =
  { code: 'badName' | 'nameTaken' | 'badBody' } | { code: 'unknownVariable'; name: string };

export function promptProblem(
  template: { kind: PromptKind; name: string; body: string; builtIn: boolean },
  takenNames: string[],
): PromptProblem | null {
  const { kind, body, builtIn } = template;
  const name = template.name.trim();
  if (!builtIn) {
    if (name === '' || name.length > PROMPT_NAME_MAX) return { code: 'badName' };
    if (takenNames.some((taken) => taken.toLowerCase() === name.toLowerCase())) {
      return { code: 'nameTaken' };
    }
  }
  // Without an image or video template, the prompt is just the post's text.
  const needsBody = kind === 'post' || kind === 'variation';
  if ((needsBody && body.trim() === '') || body.length > PROMPT_BODY_MAX)
    return { code: 'badBody' };
  const unknown = unknownVariable(kind, body);
  return unknown === null ? null : { code: 'unknownVariable', name: unknown };
}

export const POST_TEXT_IN_PROMPT_MAX = 1000;

/** Prompt for an image or a video; cut tells whether the text was too long. */
export function mediaPrompt(
  template: string,
  postText: string,
  style: string,
): { prompt: string; cut: boolean } {
  const characters = [...postText];
  const cut = characters.length > POST_TEXT_IN_PROMPT_MAX;
  const text = cut ? characters.slice(0, POST_TEXT_IN_PROMPT_MAX).join('') : postText;
  const prompt = template.trim() === '' ? text : renderPrompt(template, { post_text: text, style });
  return { prompt, cut };
}
