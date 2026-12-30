import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Api } from '../../src/shared/ipc/api';
import vi from '../../src/shared/i18n/vi.json';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

// Renderer globals as seen from page.evaluate (this project has no DOM lib).
declare const window: { api: Api };

let userData: string;
let app: ElectronApplication | undefined;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  app = undefined;
  removeTempUserData(userData);
});

async function launch(args: string[] = []): Promise<Page> {
  app = await launchApp(userData, args);
  return app.firstWindow();
}

const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

test('TC-1: the sidebar opens each section', async () => {
  const page = await launch();
  const links = mainNav(page).getByRole('link');
  await expect(links).toHaveText(['Accounts', 'Posts', 'Calendar', 'Media', 'Settings']);
  await expect(mainNav(page).locator('[aria-current=page]')).toHaveText('Accounts');

  for (const name of ['Accounts', 'Posts', 'Calendar', 'Media', 'Settings']) {
    await mainNav(page).getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(mainNav(page).locator('[aria-current=page]')).toHaveText([name]);
    const route = name === 'Settings' ? 'settings/general' : name.toLowerCase();
    expect(new URL(page.url()).hash).toBe(`#/${route}`);
  }
  await takeScreenshot(page, 'SOC-4-TC-1-settings');
});

test('TC-2: the last section opens again after a restart', async () => {
  const first = await launch();
  await mainNav(first).getByRole('link', { name: 'Calendar' }).click();
  await expect
    .poll(() => first.evaluate(() => window.api.settings.get('ui.lastSection')))
    .toBe('calendar');
  await app?.close();

  const page = await launch();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Calendar');
  expect(new URL(page.url()).hash).toBe('#/calendar');
});

test('TC-3: the language changes right away and is kept', async () => {
  const first = await launch();
  await mainNav(first).getByRole('link', { name: 'Settings' }).click();
  await first.getByText('Tiếng Việt').click();

  const expectVietnamese = async (page: Page) => {
    const { settings: _settings, main: _main, ...rest } = vi.nav;
    await expect(mainNav(page).getByRole('link')).toHaveText([
      ...Object.values(rest),
      vi.nav.settings,
    ]);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(vi.nav.settings);
    await expect(page.getByRole('group')).toContainText(vi.settings.general.language);
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  };
  await expectVietnamese(first);
  await app?.close();

  const page = await launch();
  await expectVietnamese(page);
  await expect(page.locator('html')).toHaveAttribute('data-initial-lang', 'vi');
  await takeScreenshot(page, 'SOC-4-TC-3-vietnamese');
});

test('TC-6: the OS language is used until one is saved', async () => {
  const first = await launch(['--force-system-locale=vi-VN']);
  await expect(first.locator('html')).toHaveAttribute('data-initial-lang', 'vi');
  await expect(mainNav(first).getByRole('link').first()).toHaveText(vi.nav.accounts);
  await first.evaluate(() => window.api.settings.set('ui.language', 'en'));
  await app?.close();

  const page = await launch(['--force-system-locale=vi-VN']);
  await expect(page.locator('html')).toHaveAttribute('data-initial-lang', 'en');
  await expect(mainNav(page).getByRole('link').first()).toHaveText('Accounts');
});
