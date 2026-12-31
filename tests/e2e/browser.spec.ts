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
    return (
      (win?.contentView.children ?? [])
        .filter((view): view is Electron.WebContentsView => 'webContents' in view)
        // Not the app's own page and note button.
        .filter((view) => !view.webContents.getURL().startsWith('file:'))
        .map((view) => ({
          partition: view.webContents.session.storagePath?.split(/[\\/]/).at(-1),
          path: new URL(view.webContents.getURL() || 'http://x/loading').pathname,
          visible: view.getVisible(),
          ...view.getBounds(),
        }))
    );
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
  // Nothing else is open: the app's own page, its note button and one page per tab.
  const secure = 'true true false';
  expect(preferences).toEqual([`app ${secure}`, `app ${secure}`, `web ${secure}`, `web ${secure}`]);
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

/** The view with the note button, relative to the web page that it lies over. */
async function notePlace() {
  const note = await app.evaluate(({ BrowserWindow }) => {
    const children = BrowserWindow.getAllWindows()[0]?.contentView.children ?? [];
    const last = children.at(-1) as Electron.WebContentsView | undefined;
    return last?.webContents.getURL().endsWith('#/note')
      ? { visible: last.getVisible(), ...last.getBounds() }
      : null;
  });
  const web = (await views()).filter((view) => view.visible).sort((a, b) => a.x - b.x);
  return { note, web };
}

test('the note button floats over the active page and opens the editor there', async () => {
  const page = await openTabs(['Lan', 'Minh']);
  const overlay = () => app.windows().find((win) => win.url().endsWith('#/note'));
  await expect.poll(() => overlay() !== undefined).toBe(true);
  const note = overlay() as Page;
  const button = (name: string) => note.getByRole('button', { name, exact: true });
  await expect(button('Add note')).toBeVisible();

  const closed = await notePlace();
  const pane = closed.web[0];
  expect(closed.note).toMatchObject({ visible: true, width: 56, height: 56 });
  expect(closed.note?.x).toBe((pane?.x ?? 0) + 42);
  expect(closed.note?.y).toBe((pane?.y ?? 0) + (pane?.height ?? 0) - 22 - 56);

  // The editor opens over the page, which keeps its size.
  await button('Add note').click();
  await expect(note.locator('.note-editor')).toBeFocused();
  const open = await notePlace();
  expect(open.web).toEqual(closed.web);
  expect(open.note).toMatchObject({ x: closed.note?.x, width: 356, height: 396 });
  await button('Bold').click();
  await note.keyboard.type('Client Minh');
  await takeScreenshot(note, 'note-floating-editor');

  // Switching at once loses nothing, and each account shows its own note.
  await tabs(page).filter({ hasText: 'Lan' }).getByRole('button').first().click();
  await expect(note.locator('.note-panel')).toContainText('Note for Lan');
  await expect(note.locator('.note-editor')).toHaveText('');
  await tabs(page).filter({ hasText: 'Minh' }).getByRole('button').first().click();
  await expect(note.locator('.note-editor b')).toHaveText('Client Minh');
  await button('Close').click();
  await expect(button('Edit note')).toBeVisible();
  await expect.poll(async () => (await notePlace()).note?.width).toBe(56);

  // It follows the active pane.
  await page.getByText('2 panes').click();
  await tabs(page).filter({ hasText: 'Lan' }).getByRole('button').first().click();
  await expect(button('Add note')).toBeVisible();
  await expect
    .poll(async () => {
      const place = await notePlace();
      const active = await page.locator('.browser-pane[data-active] [data-pane]').boundingBox();
      return Math.round((place.note?.x ?? 0) - (active?.x ?? 0));
    })
    .toBe(42);

  await page.getByRole('link', { name: 'List' }).click();
  await expect.poll(async () => (await notePlace()).note?.visible).toBe(false);
  await expect(page.locator('.note-text')).toHaveText(['Client Minh']);
});
