import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import type { Api } from '../../src/shared/ipc/api';
import { createTempUserData, launchApp, removeTempUserData, root } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

// Renderer globals as seen from page.evaluate (this project has no DOM lib).
declare const window: { api: Api };

const pkgVersion = (
  JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
).version;

/** Repo-relative path with forward slashes. */
function rel(file: string): string {
  return relative(root, isAbsolute(file) ? file : resolve(root, file))
    .split(sep)
    .join('/');
}

/** Env for nested runner processes, without the parent Playwright's worker variables. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('PW_') || key.startsWith('TEST_') || key === 'PLAYWRIGHT_JSON_OUTPUT_NAME')
      continue;
    env[key] = value;
  }
  return env;
}

function runNpx(args: string[]): string {
  return execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, {
    cwd: root,
    env: childEnv(),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
}

interface PwSuite {
  file?: string;
  suites?: PwSuite[];
}

interface PwReport {
  config: { rootDir: string };
  suites: PwSuite[];
}

function collectPwFiles(report: PwReport): string[] {
  const files = new Set<string>();
  const walk = (suites: PwSuite[] | undefined): void => {
    for (const s of suites ?? []) {
      if (s.file) files.add(rel(resolve(report.config.rootDir, s.file)));
      walk(s.suites);
    }
  };
  walk(report.suites);
  return [...files];
}

/** Extracts the JSON value from output that may contain leading log lines. */
function parseJsonOutput<T>(out: string, open: '[' | '{'): T {
  const start = out.indexOf(open);
  if (start < 0) throw new Error(`No JSON in output:\n${out}`);
  return JSON.parse(out.slice(start)) as T;
}

test.describe('TC-3: real app scaffold', () => {
  let app: ElectronApplication;
  const userData = createTempUserData();

  test.beforeAll(async () => {
    app = await launchApp(userData);
  });

  test.afterAll(async () => {
    await app?.close();
    removeTempUserData(userData);
  });

  test('TC-3 secure window, getVersion, unknown channel and runner collection', async () => {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');

    // 1-2. Window visible with secure webPreferences (read in the main process).
    const info = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('no window');
      // getLastWebPreferences() returns the effective preferences. It exists at
      // runtime but is missing from Electron's type definitions.
      const wc = win.webContents as typeof win.webContents & {
        getLastWebPreferences(): Electron.WebPreferences | null;
      };
      const prefs = wc.getLastWebPreferences();
      return {
        contextIsolation: prefs?.contextIsolation,
        sandbox: prefs?.sandbox,
        nodeIntegration: prefs?.nodeIntegration,
      };
    });
    expect(info).toEqual({ contextIsolation: true, sandbox: true, nodeIntegration: false });
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()),
      )
      .toBe(true);

    // 3. No Node in the renderer.
    expect(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe(
      'undefined',
    );

    // 4. getVersion through the real bundled preload.
    expect(await page.evaluate(() => window.api.app.getVersion())).toBe(pkgVersion);
    await expect(page.getByTestId('app-version')).toHaveText(`Version ${pkgVersion}`);

    // 5. Unknown channel is rejected in the preload.
    const message = await page.evaluate(async () => {
      try {
        await (window.api.invoke as (c: string) => Promise<unknown>)('not:a-channel');
        return 'resolved';
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    });
    expect(message).toContain('Unknown IPC channel');

    // 6. Evidence screenshot.
    const shot = await takeScreenshot(page, 'TC-3-scaffold');
    expect(readFileSync(shot).subarray(0, 4).toString('hex')).toBe('89504e47');

    // 7. Vitest collects only tests/unit/**/*.test.ts.
    const vitestFiles = parseJsonOutput<{ file: string }[]>(
      runNpx(['vitest', 'list', '--filesOnly', '--json']),
      '[',
    ).map((e) => rel(e.file));
    expect(vitestFiles).toContain('tests/unit/ipc/bridge.test.ts');
    expect(vitestFiles).not.toContain('tests/unit/sentinel.spec.ts');
    for (const f of vitestFiles) {
      expect(f).toMatch(/^tests\/unit\/.+\.test\.ts$/);
      expect(f.startsWith('tests/e2e/')).toBe(false);
    }

    // 8. Playwright collects only tests/e2e/**/*.spec.ts.
    const pwFiles = collectPwFiles(
      parseJsonOutput<PwReport>(runNpx(['playwright', 'test', '--list', '--reporter=json']), '{'),
    );
    expect(pwFiles).toContain('tests/e2e/scaffold.spec.ts');
    expect(pwFiles).not.toContain('tests/e2e/sentinel.test.ts');
    for (const f of pwFiles) {
      expect(f).toMatch(/^tests\/e2e\/.+\.spec\.ts$/);
      expect(f.startsWith('tests/unit/')).toBe(false);
    }
  });
});
