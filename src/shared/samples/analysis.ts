import { findObject } from '../ai/json';
import type { AiFailure } from '../ai/types';
import { countCharacters } from '../posts/rules';
import { textKey } from './text';

const TRIGGERS = [
  ...['loss_aversion', 'social_proof', 'authority', 'scarcity_urgency', 'curiosity'],
  ...['contrast_anchoring', 'identity_belonging', 'reciprocity'],
];

/** Labels and values of the customer's schema for texts (labeling-schema-text.md). */
export const LABELS = {
  funnel_stage: ['TOFU', 'MOFU', 'BOFU'],
  hook_type: [
    ...['pain_callout', 'contrarian_claim', 'curiosity_gap', 'open_question', 'proof_first'],
    ...['story_relatable', 'hot_take'],
  ],
  content_pillar: [
    ...['educational', 'case_study', 'personal_opinion', 'behind_the_scenes', 'news_trend'],
  ],
  objective: ['viral_reach', 'conversion', 'hybrid'],
  content_angle: ['debate', 'empathy', 'step_by_step', 'mistake_warning', 'storytelling'],
  psych_triggers: TRIGGERS,
  psych_secondary_1: TRIGGERS,
  psych_secondary_2: TRIGGERS,
  narrative_framework: ['PAS', 'AIDA', 'BAB', 'FAB', 'Listicle', 'Review_Unbox'],
  objection_type: [
    ...['price_too_high', 'trust_doubt', 'efficacy_doubt', 'not_suitable_for_me'],
    ...['convenience_friction', 'timing_delay', 'none'],
  ],
  proof_type: [
    ...['screenshot_review', 'stats_data', 'before_after_photo', 'third_party_cert'],
    ...['personal_story', 'none'],
  ],
  pitch_style: [
    ...['soft_native', 'demo_proof', 'comparison_anchor', 'offer_stack', 'objection_handle'],
    ...['no_pitch'],
  ],
  cta_type: ['buy_now', 'comment_keyword', 'follow_save', 'click_bio', 'none'],
  compliance_risk: ['safe', 'caution_soft_claim', 'high_risk_banned_claim'],
  text_format: [
    ...['text_only', 'single_image_long_text', 'carousel_text', 'thread_chain'],
    ...['screenshot_proof'],
  ],
  reading_structure: [
    ...['short_punchy_lines', 'numbered_list', 'story_arc', 'contrast_before_after'],
    ...['qa_dialogue', 'mini_essay'],
  ],
  attachment_type: [
    ...['none', 'meme_relatable', 'chat_screenshot', 'result_photo', 'infographic_slide'],
    ...['product_photo'],
  ],
  engagement_driver: [
    ...['debate', 'relatable_tag', 'save_utility', 'social_currency', 'curiosity_comment'],
  ],
  voice_tone: [
    ...['casual_friend', 'expert_calm', 'sarcastic', 'urgent_news', 'vulnerable_confession'],
  ],
} satisfies Record<string, readonly string[]>;

export type LabelName = keyof typeof LABELS;
export const LABEL_NAMES = Object.keys(LABELS) as LabelName[];
export const MAIN_LABELS = ['funnel_stage', 'hook_type', 'content_pillar'] as const;
export const MORE_LABELS = LABEL_NAMES.filter(
  (name) => !(MAIN_LABELS as readonly string[]).includes(name),
);
/** An answer has to prove these labels with words of the post. */
export const QUOTED_LABELS = ['funnel_stage', 'psych_triggers', 'objection_type'] as const;
export type QuotedLabel = (typeof QUOTED_LABELS)[number];
const TRIGGER_LABELS = ['psych_triggers', 'psych_secondary_1', 'psych_secondary_2'] as const;

/** Outlines to start from while the library is small; their texts are translated. */
export const BASIC_SKELETONS = ['PAS', 'AIDA', 'BAB', 'Listicle', 'Review_Unbox'] as const;
export const SKELETON_MAX = 1000;

/** What makes a post work. Everything may be missing. */
export interface Analysis {
  labels: Partial<Record<LabelName, string>>;
  /** Words of the post that show why a label fits. */
  quotes: Partial<Record<QuotedLabel, string>>;
  /** Outline of the post, such as [Mistake] + [Why] + [Proof]. */
  skeleton: string;
}

export const NO_ANALYSIS: Analysis = { labels: {}, quotes: {}, skeleton: '' };

export interface AnalysisIssue {
  field: LabelName | 'skeleton';
  code: 'missing' | 'badValue' | 'noQuote' | 'badQuote' | 'tooLong';
  /** What the answer said. */
  value: string;
}

/** Only the parts of an answer that passed all checks, and what is wrong with the rest. */
export interface CheckedAnalysis {
  analysis: Analysis;
  issues: AnalysisIssue[];
}

export type AnalyzeResult = ({ ok: true } & CheckedAnalysis) | ({ ok: false } & AiFailure);

export const isAnalyzed = ({ labels, skeleton }: Analysis): boolean =>
  skeleton.trim() !== '' || Object.keys(labels).length > 0;

export const needsQuote = (name: LabelName, value: string | undefined): name is QuotedLabel =>
  (QUOTED_LABELS as readonly string[]).includes(name) && value !== undefined && value !== 'none';

/** Chatbots like to replace quotation marks and dots. */
const quoteKey = (text: string): string =>
  textKey(text)
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replaceAll('…', '...');

export function isQuoteOf(quote: string, text: string): boolean {
  const key = quoteKey(quote);
  return key !== '' && quoteKey(text).includes(key);
}

/** Without empty texts, repeated triggers and quotes that belong to no label. */
export function cleanAnalysis({ labels, quotes, skeleton }: Analysis): Analysis {
  const clean: Analysis = { labels: {}, quotes: {}, skeleton: skeleton.trim() };
  const triggers = new Set<string>();
  for (const name of LABEL_NAMES) {
    const value = labels[name];
    if (!value) continue;
    if ((TRIGGER_LABELS as readonly string[]).includes(name)) {
      if (triggers.has(value)) continue;
      triggers.add(value);
    }
    clean.labels[name] = value;
    if (!needsQuote(name, value)) continue;
    const quote = quotes[name]?.trim();
    if (quote) clean.quotes[name] = quote;
  }
  return clean;
}

/** The values of next, and those of old where next has none. */
export function mergeAnalysis(old: Analysis, next: Analysis): Analysis {
  const quotes: Analysis['quotes'] = {};
  for (const name of QUOTED_LABELS) {
    const quote = (next.labels[name] ? next : old).quotes[name];
    if (quote) quotes[name] = quote;
  }
  return cleanAnalysis({
    labels: { ...old.labels, ...next.labels },
    quotes,
    skeleton: next.skeleton.trim() || old.skeleton,
  });
}

export type AnalysisProblem = 'badLabel' | 'badQuote' | 'skeletonTooLong';

/** Problems of an analysis that is about to be saved. Quotes may be missing. */
export function analysisProblems(analysis: Analysis, text: string): AnalysisProblem[] {
  const { labels, quotes, skeleton } = analysis;
  const problems: AnalysisProblem[] = [];
  const known = Object.entries(labels).every(
    ([name, value]) =>
      Object.hasOwn(LABELS, name) && (LABELS[name as LabelName] as string[]).includes(value),
  );
  if (!known) problems.push('badLabel');
  if (!Object.values(quotes).every((quote) => isQuoteOf(quote, text))) problems.push('badQuote');
  if (countCharacters(skeleton) > SKELETON_MAX) problems.push('skeletonTooLong');
  return problems;
}

const asText = (value: unknown): string => {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(' + ');
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
};

/** Reads the answer of a model about the text. Null if there is no analysis in it. */
export function parseAnalysis(answer: string, text: string): CheckedAnalysis | null {
  const object = findObject(answer, (key) => key === 'skeleton' || Object.hasOwn(LABELS, key));
  if (!object) return null;
  const analysis: Analysis = { labels: {}, quotes: {}, skeleton: '' };
  const issues: AnalysisIssue[] = [];
  const quotes = (
    typeof object['quotes'] === 'object' && object['quotes'] !== null ? object['quotes'] : {}
  ) as Record<string, unknown>;

  for (const name of LABEL_NAMES) {
    const said = asText(object[name]);
    if (said === '') {
      if ((MAIN_LABELS as readonly string[]).includes(name)) {
        issues.push({ field: name, code: 'missing', value: '' });
      }
      continue;
    }
    const value = LABELS[name].find((known) => known.toLowerCase() === said.toLowerCase());
    if (value === undefined) {
      issues.push({ field: name, code: 'badValue', value: said });
      continue;
    }
    if (needsQuote(name, value)) {
      const list = quotes[name];
      const quote = asText(Array.isArray(list) ? list[0] : list);
      if (!isQuoteOf(quote, text)) {
        const code = quote === '' ? 'noQuote' : 'badQuote';
        issues.push({ field: name, code, value: quote });
        continue;
      }
      analysis.quotes[name] = quote;
    }
    analysis.labels[name] = value;
  }

  const skeleton = asText(object['skeleton']);
  if (skeleton === '') issues.push({ field: 'skeleton', code: 'missing', value: '' });
  else if (countCharacters(skeleton) > SKELETON_MAX) {
    issues.push({ field: 'skeleton', code: 'tooLong', value: '' });
  } else analysis.skeleton = skeleton;
  return { analysis: cleanAnalysis(analysis), issues };
}
