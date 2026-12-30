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
  /** What the open box has: some websites ask for the files before the text. */
  first: 'composerTextbox' | 'fileInput' = 'composerTextbox',
): Promise<boolean> {
  if (!(await waitForElements(page, selectors.composerTrigger, options))) return false;
  await click(page, selectors, 'composerTrigger');
  const { postMenuItem, [first]: box } = selectors;
  if (postMenuItem.length > 0) {
    if (!(await waitForElements(page, [...box, ...postMenuItem], options))) return false;
    if (await waitForElements(page, box, { ...options, timeoutMs: 0 })) return true;
    await click(page, selectors, 'postMenuItem');
  }
  return waitForElements(page, box, options);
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

/** Attaches the files. False if the page does not show enough previews in time. */
export async function attach(
  page: Page,
  selectors: Selectors,
  paths: string[],
  options: WaitOptions,
  previews = paths.length,
): Promise<boolean> {
  const now = { ...options, timeoutMs: 0 };
  if (!(await waitForElements(page, selectors.fileInput, now))) {
    if (!(await waitForElements(page, selectors.photoVideoButton, options))) return false;
    await click(page, selectors, 'photoVideoButton');
    if (!(await waitForElements(page, selectors.fileInput, options))) return false;
  }
  await page.setFiles(`${findScript(selectors.fileInput)}[0]`, paths);
  return waitForElements(page, selectors.attachmentPreview, options, previews);
}
