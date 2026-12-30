import { click } from './click';
import { findScript, type Page } from './page';
import type { Selectors } from './selectors';
import { waitForElements, waitUntil, type WaitOptions } from './wait';

// This module exports open, fill and attach only. Publishing is up to the user.

const READ_BACK_MS = 3_000;

/** The website draws empty lines and spaces in its own way. */
function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n+/g, '\n')
    .trimEnd();
}

/** Opens the box for a new post. False if it was not found in time. */
export async function open(
  page: Page,
  selectors: Selectors,
  options: WaitOptions,
): Promise<boolean> {
  if (!(await waitForElements(page, selectors.composerTrigger, options))) return false;
  await click(page, selectors, 'composerTrigger');
  return waitForElements(page, selectors.composerTextbox, options);
}

/** Pastes the text without any key press. False if the page shows another text. */
export async function fill(
  page: Page,
  selectors: Selectors,
  text: string,
  options: WaitOptions,
): Promise<boolean> {
  if (text === '') return true;
  const box = `${findScript(selectors.composerTextbox)}[0]`;
  const pasted = await page.evaluate(`((box, text) => {
    if (!box) return false;
    box.focus();
    const data = new DataTransfer();
    data.setData('text/plain', text);
    box.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return true;
  })(${box}, ${JSON.stringify(text)})`);
  if (!pasted) return false;
  return waitUntil(
    async () => {
      const textValue = await page.evaluate(`(${box})?.innerText`);
      return typeof textValue === 'string' && normalize(textValue) === normalize(text);
    },
    { ...options, timeoutMs: Math.min(options.timeoutMs, READ_BACK_MS) },
  );
}

/** Attaches the files. False if the page does not show all of them in time. */
export async function attach(
  page: Page,
  selectors: Selectors,
  paths: string[],
  options: WaitOptions,
): Promise<boolean> {
  const now = { ...options, timeoutMs: 0 };
  if (!(await waitForElements(page, selectors.fileInput, now))) {
    if (!(await waitForElements(page, selectors.photoVideoButton, options))) return false;
    await click(page, selectors, 'photoVideoButton');
    if (!(await waitForElements(page, selectors.fileInput, options))) return false;
  }
  await page.setFiles(`${findScript(selectors.fileInput)}[0]`, paths);
  return waitForElements(page, selectors.attachmentPreview, options, paths.length);
}
