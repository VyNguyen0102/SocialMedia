import { expect, it, vi } from 'vitest';
import { getOsLocale } from '../../../src/main/locale/os-locale';

vi.mock('electron', () => ({ app: {} }));

const FORCE = ['--force-system-locale=vi-VN'];

it.each([
  { isPackaged: false, argv: FORCE, preferred: ['en-US'], locale: 'en', expected: 'vi-VN' },
  { isPackaged: true, argv: FORCE, preferred: ['en-US'], locale: 'en', expected: 'en-US' },
  { isPackaged: false, argv: [], preferred: ['vi-VN', 'en-US'], locale: 'en', expected: 'vi-VN' },
  { isPackaged: false, argv: [], preferred: [], locale: 'vi', expected: 'vi' },
  { isPackaged: false, argv: [], preferred: [], locale: '', expected: 'en' },
])('TC-23: resolves $expected from $preferred / $locale', (c) => {
  const app = {
    isPackaged: c.isPackaged,
    getPreferredSystemLanguages: () => c.preferred,
    getLocale: () => c.locale,
  };
  expect(getOsLocale({ app, argv: c.argv })).toBe(c.expected);
});
