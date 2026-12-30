const CLOSING = { '[': ']', '{': '}' };

/** The end of the array or object that starts at the given bracket, or -1. */
export function jsonEnd(text: string, start: number): number {
  const open = text[start] as keyof typeof CLOSING;
  const close = CLOSING[open];
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === open) depth++;
    else if (char === close && --depth === 0) return index;
  }
  return -1;
}

/** JSON.parse that also accepts line breaks inside strings, which some models do not escape. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const strings = text.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (string) =>
      string.replace(/\r?\n/g, '\\n').replaceAll('\t', '\\t'),
    );
    return JSON.parse(strings);
  }
}

/** The first object in an answer that has a known key. */
export function findObject(
  answer: string,
  isKnown: (key: string) => boolean,
): Record<string, unknown> | null {
  for (let start = answer.indexOf('{'); start >= 0; start = answer.indexOf('{', start + 1)) {
    const end = jsonEnd(answer, start);
    if (end < 0) continue;
    try {
      const value = parseJson(answer.slice(start, end + 1)) as Record<string, unknown>;
      if (Object.keys(value).some(isKnown)) return value;
    } catch {
      // A bracket in the prose.
    }
  }
  return null;
}
