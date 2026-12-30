import { expect, it } from 'vitest';
import { catalogs } from '../../../src/shared/i18n';

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[prefix + key, value] as [string, string]]
      : flatten(value, `${prefix}${key}.`),
  );
}

/** Base key (without plural suffix) -> the texts of all its forms. */
function group(tree: Tree): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const [key, text] of flatten(tree)) {
    const base = key.replace(/_(zero|one|two|few|many|other)$/, '');
    groups.set(base, [...(groups.get(base) ?? []), text]);
  }
  return groups;
}

const placeholders = (text = '') => [...new Set(text.match(/{{\w+}}/g))].sort().join();

/** Returns the keys whose Vietnamese text is missing, extra, empty or has other placeholders. */
function problems(en: Tree, vi: Tree): string[] {
  const [source, target] = [group(en), group(vi)];
  return [...new Set([...source.keys(), ...target.keys()])].filter((key) => {
    const [from, to] = [source.get(key), target.get(key)];
    if (!from || !to) return true;
    const expected = placeholders(from.at(-1)); // The _other form comes last.
    return to.some((text) => text.trim() === '' || placeholders(text) !== expected);
  });
}

it('TC-4: the Vietnamese catalog matches the English one', () => {
  expect(problems(catalogs.en.translation, catalogs.vi.translation)).toEqual([]);
});

it.each([
  ['a missing key', { a: 'A', b: 'B' }, { a: 'A' }, ['b']],
  ['an empty text', { a: 'A' }, { a: '' }, ['a']],
  ['another placeholder', { n: { a: '{{x}}' } }, { n: { a: '{{y}}' } }, ['n.a']],
  ['fewer plural forms', { a_one: 'one', a_other: '{{count}}' }, { a_other: '{{count}}' }, []],
])('TC-4: the checker handles %s', (_label, en, vi, expected) => {
  expect(problems(en as Tree, vi as Tree)).toEqual(expected);
});
