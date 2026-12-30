import type { WebContents } from 'electron';
import type { Candidate } from './selectors';

/** The website, as far as the automation may touch it. */
export interface Page {
  /** Runs a script and returns its value. */
  evaluate(script: string): Promise<unknown>;
  /** Chooses files in the file input that the script returns. */
  setFiles(script: string, paths: string[]): Promise<void>;
}

/** Script expression: the visible elements of the first candidate that has any. */
export function findScript(candidates: Candidate[]): string {
  return `((candidates) => {
    const plain = (text) => (text || '').normalize('NFC').replace(/[\\u2018\\u2019]/g, "'").toLowerCase();
    for (const { css, text } of candidates) {
      let elements;
      try {
        elements = [...document.querySelectorAll(css)];
      } catch {
        continue;
      }
      const found = elements.filter((element) => {
        if (element.type !== 'file' && element.getClientRects().length === 0) return false;
        if (!text) return true;
        const own = plain([element.getAttribute('aria-label'), element.textContent].join(' '));
        return text.some((part) => own.includes(plain(part)));
      });
      if (found.length > 0) return found;
    }
    return [];
  })(${JSON.stringify(candidates)})`;
}

/** Any number that the page's own scripts do not use. */
const WORLD_ID = 1001;

export function createPage(contents: WebContents): Page {
  return {
    evaluate: (script) =>
      contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: script }]) as Promise<unknown>,
    async setFiles(script, paths) {
      const { debugger: connection } = contents;
      const wasAttached = connection.isAttached();
      if (!wasAttached) connection.attach('1.3');
      try {
        const { result, exceptionDetails } = (await connection.sendCommand('Runtime.evaluate', {
          expression: script,
        })) as { result: { objectId?: string }; exceptionDetails?: { text?: string } };
        if (exceptionDetails) throw new Error(exceptionDetails.text ?? 'Script failed');
        if (result.objectId === undefined) throw new Error('No file input');
        await connection.sendCommand('DOM.setFileInputFiles', {
          files: paths,
          objectId: result.objectId,
        });
      } finally {
        if (!wasAttached && connection.isAttached()) connection.detach();
      }
    },
  };
}
