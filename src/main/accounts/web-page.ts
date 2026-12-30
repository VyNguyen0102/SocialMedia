import type { WebContents } from 'electron';

export function isWebUrl(url: string): boolean {
  return URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol);
}

function loadErrorPage(message: string, retryUrl: string): string {
  const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = `<!doctype html><meta charset="UTF-8"><title>Error</title>
<body style="font:14px/1.5 system-ui,sans-serif;padding:32px;background:#fff;color:#1c2027">
<h1 style="font-size:18px">Could not load the page</h1>
<p>${escape(message)}</p>
<a role="button" href="${escape(retryUrl)}">Retry</a>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/**
 * Rules for pages of an account: only http and https, new windows open in the
 * same place, and a failed page shows an error with a retry link.
 */
export function restrictToWeb(contents: WebContents, getRetryUrl: () => string): void {
  const blockOtherSchemes = (event: { url: string; preventDefault(): void }): void => {
    if (!isWebUrl(event.url)) event.preventDefault();
  };
  contents.on('will-navigate', blockOtherSchemes);
  contents.on('will-redirect', blockOtherSchemes);
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void contents.loadURL(url).catch(() => undefined);
    return { action: 'deny' };
  });
  contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    const aborted = code === -3; // A newer navigation replaced this one.
    if (isMainFrame && !aborted) {
      void contents.loadURL(loadErrorPage(description, getRetryUrl())).catch(() => undefined);
    }
  });
}
