import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it } from 'vitest';
import { registerSettingsSection } from '../../../src/renderer/src/settings/registry';
import { SettingsPage } from '../../../src/renderer/src/settings/SettingsPage';
import { createI18n } from '../../../src/shared/i18n';

it('TC-10: the Settings page lists registered sections in order', () => {
  const section = (
    id: string,
    order: number,
    labelKey: 'nav.media' | 'nav.posts' | 'nav.calendar',
  ) => registerSettingsSection({ id, order, labelKey, component: () => `body of ${id}` });
  section('last', 20, 'nav.media');
  section('general', 0, 'nav.posts');
  section('middle', 10, 'nav.calendar');

  const html = renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n: createI18n({ lng: 'vi' }) },
      createElement(
        MemoryRouter,
        { initialEntries: ['/settings/middle'] },
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: '/settings/:sectionId?',
            element: createElement(SettingsPage),
          }),
        ),
      ),
    ),
  );
  expect([...html.matchAll(/<a[^>]*>([^<]*)</g)].map((match) => match[1])).toEqual([
    'Bài viết',
    'Lịch',
    'Thư viện',
  ]);
  expect(html).toContain('body of middle');
});
