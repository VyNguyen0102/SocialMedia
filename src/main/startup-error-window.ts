import { app, BrowserWindow, shell } from 'electron';

const ACTION_SCHEME = 'startup-action:';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function pageHtml(reason: string, dbPath: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Social Media Manager</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 0; padding: 28px; color: #1f2328; background: #fff; }
  h1 { font-size: 18px; margin: 0 0 12px; }
  code { display: block; padding: 8px 10px; background: #f3f4f6; border-radius: 6px; overflow-wrap: anywhere; }
  nav { margin-top: 24px; display: flex; gap: 8px; }
  a { padding: 6px 14px; border: 1px solid #c9ced6; border-radius: 6px; color: inherit; text-decoration: none; }
</style>
</head>
<body>
<h1>Social Media Manager could not start</h1>
<p data-testid="startup-error-reason">${escapeHtml(reason)}</p>
<p>Your data has not been changed. Database file:</p>
<code data-testid="startup-error-path">${escapeHtml(dbPath)}</code>
<nav>
  <a role="button" href="${ACTION_SCHEME}open-folder">Open data folder</a>
  <a role="button" href="${ACTION_SCHEME}quit">Quit</a>
</nav>
</body>
</html>`;
}

/**
 * Shown instead of the main window when the database cannot be opened or
 * migrated. The page has no preload and no scripts: its two buttons are links
 * that the main process intercepts.
 */
export function createStartupErrorWindow(reason: string, dbPath: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 560,
    height: 380,
    title: 'Social Media Manager',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
    if (event.url === `${ACTION_SCHEME}open-folder`) void shell.openPath(app.getPath('userData'));
    if (event.url === `${ACTION_SCHEME}quit`) app.quit();
  });
  win.on('closed', () => app.quit());
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pageHtml(reason, dbPath))}`);
  return win;
}
