import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeFacebook } from './helpers/fake-facebook';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

let userData: string;
let app: ElectronApplication;
let facebook: Awaited<ReturnType<typeof startFakeFacebook>>;

test.beforeEach(async () => {
  userData = createTempUserData();
  facebook = await startFakeFacebook();
});

test.afterEach(async () => {
  await app.close();
  facebook.stop();
  removeTempUserData(userData);
});

async function launch(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], facebook.env);
  return app.firstWindow();
}

/** Opens a tab for each name, in this order. */
async function openTabs(names: string[]): Promise<Page> {
  seedAccounts(
    userData,
    names.map((name) => ({ name, type: 'personal' })),
  );
  const page = await launch();
  for (const name of names) await openAccount(page, name);
  return page;
}

async function openAccount(page: Page, name: string): Promise<void> {
  await page.getByRole('link', { name: 'List' }).click();
  const row = page.locator('.account').filter({ hasText: name });
  await row.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(activeTab(page)).toContainText(name);
}

const tabs = (page: Page) => page.locator('.browser-tab');
const activeTab = (page: Page) => page.locator('.browser-tab[data-active]');

/** The web views of the main window. */
function views() {
  return app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows();
    return (win?.contentView.children ?? [])
      .filter((view): view is Electron.WebContentsView => 'webContents' in view)
      .filter((view) => view.webContents !== win?.webContents)
      .map((view) => ({
        partition: view.webContents.session.storagePath?.split(/[\\/]/).at(-1),
        path: new URL(view.webContents.getURL() || 'http://x/loading').pathname,
        visible: view.getVisible(),
        ...view.getBounds(),
      }));
  });
}

/** Runs code in the visible page. */
function inPage(code: string): Promise<unknown> {
  return app.evaluate(({ BrowserWindow }, script) => {
    const [win] = BrowserWindow.getAllWindows();
    const view = win?.contentView.children.find(
      (child) =>
        'webContents' in child && child.webContents !== win.webContents && child.getVisible(),
    ) as Electron.WebContentsView;
    return view.webContents.executeJavaScript(script) as Promise<unknown>;
  }, code);
}

test('TC-1, TC-4: one tab per account in its own session', async () => {
  const page = await openTabs(['Lan', 'Minh']);
  await expect(tabs(page)).toHaveCount(2);
  await expect.poll(async () => (await views()).map((view) => view.path)).toEqual(['/', '/']);
  const partitions = (await views()).map((view) => view.partition);
  expect(new Set(partitions).size).toBe(2);
  for (const partition of partitions) expect(partition).toMatch(/^acct-[0-9a-f-]{36}$/);

  await openAccount(page, 'Lan');
  await expect(tabs(page)).toHaveCount(2);
  await expect.poll(async () => (await views()).map((view) => view.visible)).toEqual([true, false]);

  // The views must not cover the other pages of the app.
  await page.getByRole('link', { name: 'List' }).click();
  await expect.poll(async () => (await views()).some((view) => view.visible)).toBe(false);

  // Security settings, and a closed tab goes away with its page.
  const preferences = await app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .map((contents) => {
        const all = contents as unknown as { getLastWebPreferences(): Electron.WebPreferences };
        const { sandbox, contextIsolation, nodeIntegration } = all.getLastWebPreferences();
        const isApp = contents.getURL().startsWith('file:');
        return [isApp ? 'app' : 'web', sandbox, contextIsolation, nodeIntegration].join(' ');
      })
      .sort(),
  );
  // Nothing else is open: the app's own page and one page per tab.
  const secure = 'true true false';
  expect(preferences).toEqual([`app ${secure}`, `web ${secure}`, `web ${secure}`]);
  await page.getByRole('link', { name: 'Browser' }).click();
  await page.getByRole('button', { name: 'Close Lan' }).click();
  await expect(activeTab(page)).toContainText('Minh');
  await expect.poll(async () => (await views()).map((view) => view.visible)).toEqual([true]);
});

test('TC-2, TC-6: three panes and the keyboard', async () => {
  const page = await openTabs(['Lan', 'Minh', 'Chi', 'Dung']);
  await page.getByText('3 panes').click();
  await expect(page.locator('.browser-pane')).toHaveCount(3);
  await expect
    .poll(async () => (await views()).filter((view) => view.visible && view.width > 0).length)
    .toBe(3);
  const shown = (await views()).filter((view) => view.visible).sort((a, b) => a.x - b.x);
  const inner = await page.evaluate('[innerWidth, innerHeight]');
  const [width, height] = inner as [number, number];
  shown.forEach((view, index) => {
    expect(view.height).toBeGreaterThan(300);
    expect(view.y + view.height).toBeLessThanOrEqual(height);
    expect(view.x + view.width).toBeLessThanOrEqual(shown[index + 1]?.x ?? width);
  });
  await takeScreenshot(page, 'SOC-11-panes');

  // Playwright's own key presses skip Electron's before-input-event.
  const press = (keyCode: string, inWebPage: boolean) =>
    app.evaluate(
      ({ webContents }, key) => {
        const target = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith('file:') !== key.inWebPage);
        const mod = process.platform === 'darwin' ? 'meta' : 'control';
        target?.sendInputEvent({ type: 'keyDown', keyCode: key.keyCode, modifiers: [mod] });
      },
      { keyCode, inWebPage },
    );
  await press('3', false);
  await expect(activeTab(page)).toContainText('Chi');
  await press('1', true);
  await expect(activeTab(page)).toContainText('Lan');
});

test('TC-3: switching tabs keeps the page', async () => {
  const page = await openTabs(['Lan', 'Minh']);
  await expect.poll(() => inPage('document.readyState')).toBe('complete');
  await inPage(`document.body.innerHTML = '<input value=""><div style="height:5000px">';
    document.querySelector('input').value = 'typed'; window.scrollTo(0, 700);`);
  await tabs(page).filter({ hasText: 'Lan' }).getByRole('button', { name: 'Lan' }).first().click();
  await expect(activeTab(page)).toContainText('Lan');
  await expect.poll(() => inPage('document.querySelector("input")?.value ?? null')).toBeNull();
  await tabs(page).filter({ hasText: 'Minh' }).getByRole('button').first().click();
  // A reload would lose all of this.
  await expect
    .poll(() => inPage('[document.querySelector("input")?.value, window.scrollY]'))
    .toEqual(['typed', 700]);
});

test('TC-5: addresses, history, and tabs after a restart', async () => {
  let page = await openTabs(['Lan', 'Minh']);
  await page.getByText('2 panes').click();
  const address = page.getByLabel('Address');
  await expect.poll(async () => (await views()).map((view) => view.path)).toEqual(['/', '/']);
  await address.fill('javascript:alert(1)');
  await address.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Enter a web address');
  const base = new URL(JSON.parse(facebook.env.SMM_TEST_FACEBOOK).loginUrl as string).origin;
  await address.fill(`${base}/groups`);
  await address.press('Enter');
  await expect(address).toHaveValue(`${base}/groups`);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(address).toHaveValue(`${base}/`);
  await page.getByRole('button', { name: 'Forward' }).click();
  await expect(address).toHaveValue(`${base}/groups`);
  await app.close();

  page = await launch();
  await page.getByRole('link', { name: 'Browser' }).click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(activeTab(page)).toContainText('Minh');
  await expect(page.getByLabel('2 panes')).toBeChecked();
  await expect
    .poll(async () => (await views()).map((view) => view.path).sort())
    .toEqual(['/', '/groups']);
});

test('the status follows the pages of the tab', async () => {
  const page = await openTabs(['Lan']);
  const go = async (path: string) => {
    await page.getByRole('link', { name: 'Browser' }).click();
    const address = page.getByLabel('Address');
    await address.fill(new URL(path, await address.inputValue()).href);
    await address.press('Enter');
  };
  const expectStatus = async (status: string) => {
    await page.getByRole('link', { name: 'List' }).click();
    await expect(page.locator('.account .badge')).toHaveText(status);
  };
  await expectStatus('Logged out');
  await go('/do-login');
  await expectStatus('Connected');
  await go('/checkpoint/1');
  await expectStatus('Checkpoint');
  await go('/home');
  await expectStatus('Connected');
});
