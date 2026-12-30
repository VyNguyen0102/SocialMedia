import { inspect } from 'node:util';

const MASK = '***';
/** Shorter values would also hide normal words. */
const KNOWN_SECRET_MIN = 6;

const SECRET_KEYS =
  'access_?token|api_?key|client_?secret|fb_exchange_token|token|secret|password|authorization|x-api-key|x-goog-api-key';
const SECRET_KEY = new RegExp(`^(${SECRET_KEYS})$`, 'i');

/** Each pattern keeps its first group, if it has one, and hides the rest. */
const PATTERNS: RegExp[] = [
  /\bEAA[A-Za-z0-9]{6,}/g, // Facebook
  /\bsk-[A-Za-z0-9_-]{6,}/g, // OpenAI, Anthropic, OpenRouter
  /\bAIza[0-9A-Za-z_-]{10,}/g, // Google
  /\br8_[A-Za-z0-9]{6,}/g, // Replicate
  /\bgsk_[A-Za-z0-9]{6,}/g, // Groq
  /(?<!\d)\d{6,}:[A-Za-z0-9_-]{20,}/g, // Telegram, also after "/bot"
  /(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic)\s+)[^\s"',]+/gi,
  /(\bx-(?:goog-)?api-key["']?\s*[:=]\s*["']?)[^\s"',]+/gi,
  /((?:^|[?&\s])(?:access_token|client_secret|fb_exchange_token|api_key|key|token|password)=)[^&\s"'#]+/gi,
  /(:\/\/[^\s:/@]+:)[^\s/@]+(?=@)/g, // https://user:password@host
  // JSON, and properties of errors and class instances as inspect() prints them.
  new RegExp(`(\\b(?:${SECRET_KEYS})["']?\\s*:\\s*(["'\`]))(?:(?!\\2)[^\\\\]|\\\\.)+`, 'gi'),
];

export function redactText(text: string, knownSecrets: Iterable<string> = []): string {
  const known = [...knownSecrets]
    .filter((secret) => secret.length >= KNOWN_SECRET_MIN)
    .sort((a, b) => b.length - a.length); // One secret can contain another.
  const withoutKnown = known.reduce((result, secret) => result.replaceAll(secret, MASK), text);
  return PATTERNS.reduce(
    (result, pattern) =>
      result.replace(pattern, (_match, kept: unknown) =>
        typeof kept === 'string' ? kept + MASK : MASK,
      ),
    withoutKnown,
  );
}

/** Copies plain objects and arrays, and hides the values of keys such as "password". */
function hideSecretKeys(value: unknown, parents: object[] = []): unknown {
  if (typeof value !== 'object' || value === null) return value;
  // inspect() would print the original again, with its secrets.
  if (parents.includes(value)) return '[Circular]';
  const next = [...parents, value];
  if (Array.isArray(value)) return value.map((item) => hideSecretKeys(item, next));
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEY.test(key) && item != null ? MASK : hideSecretKeys(item, next),
    ]),
  );
}

/** Text of a log call, without secrets. */
export function formatForLog(data: unknown[], knownSecrets: Iterable<string> = []): string {
  const text = data
    .map((item) =>
      typeof item === 'string'
        ? item
        : inspect(hideSecretKeys(item), { depth: 6, breakLength: Infinity }),
    )
    .join(' ');
  return redactText(text, knownSecrets);
}
