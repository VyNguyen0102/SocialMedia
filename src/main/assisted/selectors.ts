import { readFileSync } from 'node:fs';
import type { Platform } from '../../shared/accounts/types';
import facebook from './selectors.json';
import instagram from './selectors-instagram.json';
import threads from './selectors-threads.json';

const BUNDLED = { facebook, instagram, threads };

export const SELECTOR_KEYS = [
  'composerTrigger',
  // Some websites ask what to create first.
  'postMenuItem',
  'composerTextbox',
  'photoVideoButton',
  'fileInput',
  'attachmentPreview',
  'postButton',
] as const;

export type SelectorKey = (typeof SELECTOR_KEYS)[number];

/** An element that matches css and, if given, has one of the texts or labels. */
export interface Candidate {
  css: string;
  text?: string[];
}

/** The first candidate that is on the page wins. */
export type Selectors = Record<SelectorKey, Candidate[]>;

function isCandidate(value: unknown): value is Candidate {
  if (typeof value !== 'object' || value === null) return false;
  const { css, text } = value as Partial<Record<keyof Candidate, unknown>>;
  return (
    typeof css === 'string' &&
    css !== '' &&
    (text === undefined ||
      (Array.isArray(text) && text.length > 0 && text.every((item) => typeof item === 'string')))
  );
}

/** Throws if the text is not a selector file. */
function parse(text: string): Partial<Selectors> {
  const file = JSON.parse(text) as { version?: unknown; keys?: unknown } | null;
  if (file?.version !== 1 || typeof file.keys !== 'object' || file.keys === null) {
    throw new Error('version or keys is missing');
  }
  for (const [key, candidates] of Object.entries(file.keys)) {
    const known = SELECTOR_KEYS.some((name) => name === key);
    if (!known || !Array.isArray(candidates) || candidates.length === 0) {
      throw new Error(`wrong key ${key}`);
    }
    if (!candidates.every(isCandidate)) throw new Error(`wrong candidate in ${key}`);
  }
  return file.keys as Partial<Selectors>;
}

/** The built-in selectors, with the keys that the user's own file replaces. */
export function loadSelectors(
  platform: Platform,
  overridePath: string,
  warn: (message: string) => void = console.warn,
): { selectors: Selectors; invalid: boolean } {
  const base = BUNDLED[platform].keys as Selectors;
  let text: string;
  try {
    text = readFileSync(overridePath, 'utf8');
  } catch {
    return { selectors: base, invalid: false }; // The file is optional.
  }
  try {
    return { selectors: { ...base, ...parse(text) }, invalid: false };
  } catch (err) {
    warn(`Selector override file is invalid, using built-in selectors: ${String(err)}`);
    return { selectors: base, invalid: true };
  }
}
